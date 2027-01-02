import json
import sqlite3
from collections import defaultdict
from typing import Any
import networkx as nx


def _load_doc_catalog(conn: sqlite3.Connection) -> dict[str, dict[str, Any]]:
    all_doc_rows = conn.execute("SELECT * FROM documents_dag").fetchall()
    doc_catalog: dict[str, dict[str, Any]] = {}
    for r in all_doc_rows:
        doc_catalog[r["doc_id"]] = {
            "doc_id": r["doc_id"],
            "name": r["name"],
            "issuing_office": r["issuing_office"],
            "avg_wait_days": int(r["avg_wait_days"]),
            "prerequisites": json.loads(r["prerequisites_json"]),
            "fees_inr": int(r["fees_inr"]),
            "validity_days": r["validity_days"],
        }
    return doc_catalog


def _schedule_office_phases(
    doc_catalog: dict[str, dict[str, Any]],
    graph: nx.DiGraph,
    topo_order: list[str],
    target_doc_ids: set[str],
) -> list[tuple[str, list[str]]]:
    """
    Partition target_doc_ids into sequential issuing-office visit phases so that
    every prerequisite strictly precedes its dependents across and within groups.
    """
    done = set(graph.nodes()) - target_doc_ids
    remaining = [d_id for d_id in topo_order if d_id in target_doc_ids]
    topo_idx = {d_id: idx for idx, d_id in enumerate(topo_order)}
    office_phases: list[tuple[str, list[str]]] = []

    while remaining:
        ready_docs = [
            d_id
            for d_id in remaining
            if all(pred in done for pred in graph.predecessors(d_id))
        ]
        if not ready_docs:
            raise ValueError("Document dependency graph contains a cycle.")

        ready_by_office: dict[str, list[str]] = defaultdict(list)
        for d_id in ready_docs:
            ready_by_office[doc_catalog[d_id]["issuing_office"]].append(d_id)

        ready_set = set(ready_docs)
        blocked_count_by_office: dict[str, int] = defaultdict(int)
        for d_id in remaining:
            if d_id not in ready_set:
                blocked_count_by_office[doc_catalog[d_id]["issuing_office"]] += 1

        chosen_office = min(
            ready_by_office.keys(),
            key=lambda office: (
                blocked_count_by_office[office] > 0,
                min(topo_idx[d_id] for d_id in ready_by_office[office]),
                office,
            ),
        )

        phase_docs: list[str] = []
        while True:
            added = False
            for d_id in list(remaining):
                if doc_catalog[d_id]["issuing_office"] == chosen_office and all(
                    pred in done for pred in graph.predecessors(d_id)
                ):
                    phase_docs.append(d_id)
                    done.add(d_id)
                    remaining.remove(d_id)
                    added = True
            if not added:
                break

        office_phases.append((chosen_office, phase_docs))

    return office_phases


def sort_tracked_docs_topologically(
    conn: sqlite3.Connection,
    tracked_doc_ids: list[str],
) -> list[str]:
    """Order tracked document IDs in prerequisite-before-dependent office-phase order."""
    if not tracked_doc_ids:
        return []

    doc_catalog = _load_doc_catalog(conn)
    target_set = {d_id for d_id in tracked_doc_ids if d_id in doc_catalog}
    closure: set[str] = set()

    def _collect(d_id: str) -> None:
        if d_id in closure or d_id not in doc_catalog:
            return
        closure.add(d_id)
        for prereq_id in doc_catalog[d_id]["prerequisites"]:
            _collect(prereq_id)

    for d_id in target_set:
        _collect(d_id)

    graph = nx.DiGraph()
    for d_id in closure:
        graph.add_node(d_id)
    for d_id in closure:
        for prereq_id in doc_catalog[d_id]["prerequisites"]:
            if prereq_id in closure:
                graph.add_edge(prereq_id, d_id)

    if not nx.is_directed_acyclic_graph(graph):
        return list(tracked_doc_ids)

    topo_order = list(
        nx.lexicographical_topological_sort(
            graph,
            key=lambda d_id: (doc_catalog[d_id]["avg_wait_days"], d_id),
        )
    )
    phases = _schedule_office_phases(doc_catalog, graph, topo_order, target_set)
    ordered = [d_id for _, docs in phases for d_id in docs]
    ordered_set = set(ordered)
    for d_id in tracked_doc_ids:
        if d_id not in ordered_set:
            ordered.append(d_id)
    return ordered


def build_readiness_dag(
    conn: sqlite3.Connection,
    scheme_ids: list[str],
    already_held_doc_ids: list[str] | None = None,
    existing_statuses: dict[str, str] | None = None,
) -> dict[str, Any]:
    """
    Build a deduplicated NetworkX DAG for required documents across scheme_ids,
    group by issuing_office in prerequisite-before-dependent phase order,
    and compute the critical-path wait time in days.
    """
    held_set = set(already_held_doc_ids or [])
    status_map = existing_statuses or {}
    unique_scheme_ids = list(dict.fromkeys(scheme_ids))
    if not unique_scheme_ids:
        raise ValueError("scheme_ids must not be empty.")

    placeholders = ",".join("?" for _ in unique_scheme_ids)
    scheme_rows = conn.execute(
        f"SELECT scheme_id, required_doc_ids_json FROM schemes WHERE is_active = 1 AND scheme_id IN ({placeholders})",
        unique_scheme_ids,
    ).fetchall()
    found_ids = {r["scheme_id"] for r in scheme_rows}
    unknown_ids = [s for s in unique_scheme_ids if s not in found_ids]
    if unknown_ids:
        raise ValueError(f"Unknown or inactive scheme_id(s): {', '.join(unknown_ids)}")

    doc_catalog = _load_doc_catalog(conn)

    # Map each required document to the schemes that need it (including transitive prerequisites)
    doc_to_schemes: dict[str, set[str]] = defaultdict(set)

    def _add_with_prereqs(doc_id: str, scheme_id: str) -> None:
        if doc_id not in doc_catalog:
            return
        if scheme_id in doc_to_schemes[doc_id]:
            return
        doc_to_schemes[doc_id].add(scheme_id)
        for prereq_id in doc_catalog[doc_id]["prerequisites"]:
            _add_with_prereqs(prereq_id, scheme_id)

    for s_row in scheme_rows:
        s_id = s_row["scheme_id"]
        for d_id in json.loads(s_row["required_doc_ids_json"]):
            _add_with_prereqs(d_id, s_id)

    required_doc_ids = set(doc_to_schemes.keys())

    # Build NetworkX DiGraph; held or already OBTAINED docs contribute 0 remaining wait days
    graph = nx.DiGraph()
    for d_id in required_doc_ids:
        is_held = d_id in held_set
        is_satisfied = is_held or status_map.get(d_id) == "OBTAINED"
        wait = 0 if is_satisfied else doc_catalog[d_id]["avg_wait_days"]
        graph.add_node(d_id, avg_wait_days=wait, held=is_held, satisfied=is_satisfied)

    for d_id in required_doc_ids:
        for prereq_id in doc_catalog[d_id]["prerequisites"]:
            if prereq_id in required_doc_ids:
                graph.add_edge(prereq_id, d_id)

    if not nx.is_directed_acyclic_graph(graph):
        raise ValueError("Document dependency graph contains a cycle.")

    topo_order = list(
        nx.lexicographical_topological_sort(
            graph,
            key=lambda d_id: (doc_catalog[d_id]["avg_wait_days"], d_id),
        )
    )

    # Longest-path DP for critical-path wait time
    best_dist: dict[str, int] = {}
    best_path: dict[str, list[str]] = {}
    for node in topo_order:
        node_wait = graph.nodes[node]["avg_wait_days"]
        preds = list(graph.predecessors(node))
        if not preds:
            best_dist[node] = node_wait
            best_path[node] = [node] if not graph.nodes[node]["satisfied"] else []
        else:
            best_pred = max(preds, key=lambda p: best_dist[p])
            best_dist[node] = best_dist[best_pred] + node_wait
            suffix = [node] if not graph.nodes[node]["satisfied"] else []
            best_path[node] = best_path[best_pred] + suffix

    if topo_order:
        end_node = max(topo_order, key=lambda n: best_dist[n])
        critical_path_days = best_dist[end_node]
        critical_path_doc_ids = [] if critical_path_days == 0 else best_path[end_node]
    else:
        critical_path_days = 0
        critical_path_doc_ids = []

    # Group non-held documents by issuing_office in prerequisite-preserving phases
    non_held_ids = {d_id for d_id in required_doc_ids if d_id not in held_set}
    office_phases = _schedule_office_phases(doc_catalog, graph, topo_order, non_held_ids)
    office_groups = [
        {
            "issuing_office": office,
            "docs": [
                {
                    "doc_id": d_id,
                    "name": doc_catalog[d_id]["name"],
                    "avg_wait_days": doc_catalog[d_id]["avg_wait_days"],
                    "fees_inr": doc_catalog[d_id]["fees_inr"],
                    "prerequisites": doc_catalog[d_id]["prerequisites"],
                    "status": "OBTAINED" if d_id in held_set else status_map.get(d_id, "PENDING"),
                    "required_by_schemes": sorted(doc_to_schemes[d_id]),
                }
                for d_id in phase_doc_ids
            ],
        }
        for office, phase_doc_ids in office_phases
    ]

    dag_nodes = [
        {
            "doc_id": d_id,
            "name": doc_catalog[d_id]["name"],
            "avg_wait_days": doc_catalog[d_id]["avg_wait_days"],
            "held": d_id in held_set,
            "status": "OBTAINED" if d_id in held_set else status_map.get(d_id, "PENDING"),
            "required_by_schemes": sorted(doc_to_schemes[d_id]),
        }
        for d_id in topo_order
    ]
    dag_edges = [{"from": u, "to": v} for u, v in graph.edges()]

    return {
        "total_unique_docs": len(required_doc_ids),
        "remaining_docs": len(non_held_ids),
        "critical_path_days": critical_path_days,
        "critical_path_doc_ids": critical_path_doc_ids,
        "office_groups": office_groups,
        "dag_nodes": dag_nodes,
        "dag_edges": dag_edges,
    }
