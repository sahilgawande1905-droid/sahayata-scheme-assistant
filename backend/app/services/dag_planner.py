import json
import sqlite3
from collections import defaultdict
from typing import Any
import networkx as nx


def build_readiness_dag(
    conn: sqlite3.Connection,
    scheme_ids: list[str],
    already_held_doc_ids: list[str] | None = None,
    existing_statuses: dict[str, str] | None = None,
) -> dict[str, Any]:
    """
    Build a deduplicated NetworkX DAG for required documents across scheme_ids,
    group by issuing_office, and compute the critical-path wait time in days.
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

    # Build NetworkX DiGraph for remaining (non-held) documents
    graph = nx.DiGraph()
    for d_id in required_doc_ids:
        is_held = d_id in held_set
        wait = 0 if is_held else doc_catalog[d_id]["avg_wait_days"]
        graph.add_node(d_id, avg_wait_days=wait, held=is_held)

    for d_id in required_doc_ids:
        for prereq_id in doc_catalog[d_id]["prerequisites"]:
            if prereq_id in required_doc_ids:
                graph.add_edge(prereq_id, d_id)

    if not nx.is_directed_acyclic_graph(graph):
        raise ValueError("Document dependency graph contains a cycle.")

    topo_order = list(nx.topological_sort(graph))

    # Longest-path DP for critical-path wait time
    best_dist: dict[str, int] = {}
    best_path: dict[str, list[str]] = {}
    for node in topo_order:
        node_wait = graph.nodes[node]["avg_wait_days"]
        preds = list(graph.predecessors(node))
        if not preds:
            best_dist[node] = node_wait
            best_path[node] = [node] if not graph.nodes[node]["held"] else []
        else:
            best_pred = max(preds, key=lambda p: best_dist[p])
            best_dist[node] = best_dist[best_pred] + node_wait
            suffix = [node] if not graph.nodes[node]["held"] else []
            best_path[node] = best_path[best_pred] + suffix

    if topo_order:
        end_node = max(topo_order, key=lambda n: best_dist[n])
        critical_path_days = best_dist[end_node]
        critical_path_doc_ids = best_path[end_node]
    else:
        critical_path_days = 0
        critical_path_doc_ids = []

    # Group non-held documents by issuing_office in topological order
    office_map: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for d_id in topo_order:
        if d_id in held_set:
            continue
        info = doc_catalog[d_id]
        office_map[info["issuing_office"]].append({
            "doc_id": d_id,
            "name": info["name"],
            "avg_wait_days": info["avg_wait_days"],
            "fees_inr": info["fees_inr"],
            "prerequisites": info["prerequisites"],
            "status": status_map.get(d_id, "PENDING"),
            "required_by_schemes": sorted(doc_to_schemes[d_id]),
        })

    office_groups = [
        {"issuing_office": office, "docs": docs}
        for office, docs in office_map.items()
    ]

    dag_nodes = [
        {
            "doc_id": d_id,
            "name": doc_catalog[d_id]["name"],
            "avg_wait_days": doc_catalog[d_id]["avg_wait_days"],
            "held": d_id in held_set,
        }
        for d_id in topo_order
    ]
    dag_edges = [{"from": u, "to": v} for u, v in graph.edges()]

    return {
        "total_unique_docs": len(required_doc_ids),
        "critical_path_days": critical_path_days,
        "critical_path_doc_ids": critical_path_doc_ids,
        "office_groups": office_groups,
        "dag_nodes": dag_nodes,
        "dag_edges": dag_edges,
    }
