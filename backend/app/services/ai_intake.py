import asyncio
import logging
import os
import re
from typing import Any, Literal, TypedDict

from dotenv import load_dotenv
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from pydantic_ai import Agent

from app.core.config import ENV_PATH, GEMINI_MODEL

load_dotenv(dotenv_path=ENV_PATH)

logger = logging.getLogger(__name__)

AI_TIMEOUT_SECONDS = 15.0

CORE_PROFILE_FIELDS = [
    "age",
    "gender",
    "marital_status",
    "residence_type",
    "annual_income_inr",
    "bpl_card_holder",
    "occupation",
]

INDIAN_STATES = (
    "Andhra Pradesh",
    "Arunachal Pradesh",
    "Assam",
    "Bihar",
    "Chhattisgarh",
    "Goa",
    "Gujarat",
    "Haryana",
    "Himachal Pradesh",
    "Jharkhand",
    "Karnataka",
    "Kerala",
    "Madhya Pradesh",
    "Maharashtra",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Odisha",
    "Punjab",
    "Rajasthan",
    "Sikkim",
    "Tamil Nadu",
    "Telangana",
    "Tripura",
    "Uttar Pradesh",
    "Uttarakhand",
    "West Bengal",
    "Delhi",
    "Jammu and Kashmir",
    "Ladakh",
    "Puducherry",
    "Chandigarh",
)


class ExtractedProfileSchema(BaseModel):
    age: int | None = None
    gender: Literal["female", "male", "other"] | None = None
    marital_status: Literal["single", "married", "widow", "divorced"] | None = None
    state: str | None = None
    residence_type: Literal["rural", "urban"] | None = None
    annual_income_inr: int | None = None
    bpl_card_holder: bool | None = None
    occupation: Literal["student", "farmer", "unemployed", "salaried", "self_employed"] | None = None
    social_category: Literal["SC", "ST", "OBC", "EWS", "GENERAL"] | None = None
    attendance_pct: float | None = None
    owns_pucca_house: bool | None = None
    gram_sabha_priority: bool | None = None
    owns_cultivable_land: bool | None = None
    income_tax_payer: bool | None = None
    is_pregnant_or_lactating: bool | None = None
    skill_center_enrolled: bool | None = None
    aadhaar_bank_seeded: bool | None = None
    contradictions: list[dict[str, Any]] = Field(default_factory=list)


class FollowUpOutput(BaseModel):
    questions: list[str] = Field(default_factory=list)


class TranslatedSummaryOutput(BaseModel):
    summaries: dict[str, str] = Field(default_factory=dict)


_extract_agent: Agent | None = None
_followup_agent: Agent | None = None
_translate_agent: Agent | None = None


def _get_extract_agent() -> Agent:
    global _extract_agent
    if _extract_agent is None:
        _extract_agent = Agent(
            GEMINI_MODEL,
            output_type=ExtractedProfileSchema,
            system_prompt=(
                "You are a structured intake assistant for Indian public welfare schemes. "
                "Extract ONLY explicitly stated citizen facts into the schema. "
                "NEVER guess or default missing fields to False or 0—leave unmentioned fields as null. "
                "If the new text contradicts any existing profile facts, add a structured object "
                "{field, previous_value, new_value, source_turn, reason} to `contradictions`."
            ),
        )
    return _extract_agent


def _get_followup_agent() -> Agent:
    global _followup_agent
    if _followup_agent is None:
        _followup_agent = Agent(
            GEMINI_MODEL,
            output_type=FollowUpOutput,
            system_prompt=(
                "Generate up to 3 concise, respectful plain-language follow-up questions to clarify "
                "missing fields or resolve contradictions, written in the requested target language (en, hi, or mr)."
            ),
        )
    return _followup_agent


def _get_translate_agent() -> Agent:
    global _translate_agent
    if _translate_agent is None:
        _translate_agent = Agent(
            GEMINI_MODEL,
            output_type=TranslatedSummaryOutput,
            system_prompt=(
                "Rewrite each scheme's already-determined plain_language_summary into the requested target language "
                "(en, hi, or mr). Preserve all clause_id citations verbatim. "
                "NEVER alter or reinterpret the eligibility status."
            ),
        )
    return _translate_agent


class IntakeState(TypedDict):
    raw_text: str
    language: str
    existing_profile: dict[str, Any]
    extracted_profile: dict[str, Any]
    contradictions: list[dict[str, Any]]
    missing_fields: list[str]
    follow_up_questions: list[str]
    ai_mode: Literal["gemini", "fallback"]


def _has_valid_api_key() -> bool:
    key = os.getenv("GOOGLE_API_KEY", "").strip()
    return bool(key) and key != "your_key_here"


def _extract_annual_income(text: str) -> int | None:
    """Parse plain-English, Hindi, and Marathi annual income expressions into INR."""
    lakh_match = re.search(
        r"(?:income|earn(?:ing|s)?|salary|rs\.?|inr|₹|आय|उत्पन्न)?\s*(?:is|of|around|about|hai|:)?\s*(\d+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs|lpa)\b",
        text,
    )
    if lakh_match:
        return int(round(float(lakh_match.group(1)) * 100_000))

    k_match = re.search(
        r"(?:income|earn(?:ing|s)?|salary|rs\.?|inr|₹)\s*(?:is|of|around|about|hai|:)?\s*(\d+(?:\.\d+)?)\s*k\b"
        r"|\b(\d+(?:\.\d+)?)\s*k\s*(?:/\s*(?:yr|year|annum)|per\s*(?:year|annum)|a\s*year|annual(?:ly)?)\b",
        text,
    )
    if k_match:
        raw_val = k_match.group(1) or k_match.group(2)
        return int(round(float(raw_val) * 1_000))

    num_match = re.search(
        r"(?:income|earn(?:ing|s)?|salary|rs\.?|inr|₹|आय|उत्पन्न)\s*(?:is|of|around|about|hai|:)?\s*(\d[\d,]*)"
        r"|\b(\d[\d,]*)\s*(?:rupees|inr|rs\.?|रुपये|रुपए|/\s*(?:yr|year|annum)|per\s*(?:year|annum)|a\s*year|annual(?:ly)?)\b",
        text,
    )
    if num_match:
        raw_val = num_match.group(1) or num_match.group(2)
        return int(raw_val.replace(",", ""))

    return None


def _deterministic_rule_extract(
    raw_text: str,
    existing_profile: dict[str, Any],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Rule-based fallback extractor when Gemini API key is absent, times out, or errors."""
    text = raw_text.lower()
    extracted: dict[str, Any] = {}

    age_match = re.search(
        r"\b(\d{1,3})\s*(?:year|yr|years|yo|saal|साल|वर्ष|वर्षांची|वर्षे)\b"
        r"|\b(?:umar|age|उम्र|वय)\s*(?:is|hai|:)?\s*(\d{1,3})\b",
        text,
    )
    if age_match:
        extracted["age"] = int(age_match.group(1) or age_match.group(2))

    income = _extract_annual_income(text)
    if income is not None:
        extracted["annual_income_inr"] = income

    for state_name in INDIAN_STATES:
        if re.search(rf"\b{re.escape(state_name.lower())}\b", text):
            extracted["state"] = state_name
            break

    if (
        re.search(r"\baadha?ar\b[^.!?;\n]{0,40}\b(?:not|un|isn'?t)\s*(?:linked|seeded|connected)\b", text)
        or re.search(r"\b(?:unlinked|unseeded)\b[^.!?;\n]{0,30}\baadha?ar\b", text)
    ):
        extracted["aadhaar_bank_seeded"] = False
    elif re.search(r"\baadha?ar\b[^.!?;\n]{0,40}\b(?:linked|seeded)\b", text):
        extracted["aadhaar_bank_seeded"] = True

    widow_negated = bool(re.search(r"\bnot\s+(?:a\s+)?(?:widow|vidhwa)\b|विधवा\s+नहीं", text))
    if not widow_negated and any(w in text for w in ["widow", "vidhwa", "विधवा"]):
        extracted["marital_status"] = "widow"
        extracted["gender"] = "female"
    elif any(w in text for w in ["female", "woman", "mother", "pregnant", "महिला"]):
        extracted["gender"] = "female"
    elif any(w in text for w in ["male", "man", "पुरुष"]):
        extracted["gender"] = "male"

    if any(w in text for w in ["rural", "village", "gram", "gaon", "gramin", "ग्रामीण", "गांव"]):
        extracted["residence_type"] = "rural"
    elif any(w in text for w in ["urban", "city", "town", "शहरी"]):
        extracted["residence_type"] = "urban"

    bpl_negated = bool(
        re.search(
            r"\b(?:no|not|without|don'?t\s+have|do\s+not\s+have)\s+(?:a\s+)?(?:bpl|below\s+poverty)\b"
            r"|बीपीएल\s*(?:कार्ड\s*)?नहीं",
            text,
        )
    )
    if bpl_negated:
        extracted["bpl_card_holder"] = False
    elif any(w in text for w in ["bpl", "below poverty", "बीपीएल"]):
        extracted["bpl_card_holder"] = True

    if any(w in text for w in ["student", "college", "studying", "छात्र"]):
        extracted["occupation"] = "student"
    elif any(w in text for w in ["farmer", "farming", "kisan", "किसान"]):
        extracted["occupation"] = "farmer"
    elif any(w in text for w in ["unemployed", "no job", "बेरोजगार"]):
        extracted["occupation"] = "unemployed"

    if "pregnant" in text or "lactating" in text:
        extracted["is_pregnant_or_lactating"] = True

    for cat in ["SC", "ST", "OBC", "EWS"]:
        if re.search(rf"\b{cat.lower()}\b", text):
            extracted["social_category"] = cat
            break

    merged = dict(existing_profile)
    contradictions: list[dict[str, Any]] = []
    for k, v in extracted.items():
        if k in existing_profile and existing_profile[k] is not None and existing_profile[k] != v:
            contradictions.append({
                "field": k,
                "previous_value": existing_profile[k],
                "new_value": v,
                "source_turn": "current_input",
                "reason": f"Field '{k}' changed from '{existing_profile[k]}' to '{v}'.",
            })
        merged[k] = v

    for field in (*CORE_PROFILE_FIELDS, "state", "aadhaar_bank_seeded"):
        merged.setdefault(field, None)

    return merged, contradictions


def _template_followups(
    missing_fields: list[str],
    contradictions: list[dict[str, Any]],
    language: str,
) -> list[str]:
    lang = language if language in {"en", "hi", "mr"} else "en"
    field_labels = {
        "en": {
            "age": "your age",
            "gender": "your gender",
            "marital_status": "your marital status",
            "residence_type": "whether you live in a rural or urban area",
            "annual_income_inr": "your annual family income in INR",
            "bpl_card_holder": "whether you hold a BPL ration card",
            "occupation": "your primary occupation",
        },
        "hi": {
            "age": "आपकी उम्र",
            "gender": "आपका लिंग",
            "marital_status": "आपकी वैवाहिक स्थिति",
            "residence_type": "आप ग्रामीण या शहरी क्षेत्र में रहते हैं",
            "annual_income_inr": "आपकी वार्षिक पारिवारिक आय (रुपये में)",
            "bpl_card_holder": "क्या आपके पास बीपीएल राशन कार्ड है",
            "occupation": "आपका मुख्य व्यवसाय",
        },
        "mr": {
            "age": "तुमचे वय",
            "gender": "तुमचे लिंग",
            "marital_status": "तुमची वैवाहिक स्थिती",
            "residence_type": "तुम्ही ग्रामीण किंवा शहरी भागात राहता का",
            "annual_income_inr": "तुमचे वार्षिक कौटुंबिक उत्पन्न (रुपयांमध्ये)",
            "bpl_card_holder": "तुमच्याकडे बीपीएल रेशन कार्ड आहे का",
            "occupation": "तुमचा मुख्य व्यवसाय",
        },
    }
    templates = {
        "en": "Please confirm {label}.",
        "hi": "कृपया {label} की पुष्टि करें।",
        "mr": "कृपया {label} याची पुष्टी करा.",
    }
    questions: list[str] = []
    if contradictions:
        c_reason = contradictions[0]["reason"] if isinstance(contradictions[0], dict) else str(contradictions[0])
        if lang == "hi":
            questions.append(f"कृपया विरोधाभासी जानकारी स्पष्ट करें: {c_reason}")
        elif lang == "mr":
            questions.append(f"कृपया विरोधाभासी माहिती स्पष्ट करा: {c_reason}")
        else:
            questions.append(f"Please clarify conflicting information: {c_reason}")

    for field in missing_fields:
        if len(questions) >= 3:
            break
        label = field_labels[lang].get(field, field.replace("_", " "))
        questions.append(templates[lang].format(label=label))
    return questions


async def _node_extract_facts(state: IntakeState) -> dict[str, Any]:
    raw_text = state["raw_text"]
    existing = state.get("existing_profile") or {}
    use_gemini = _has_valid_api_key()

    if use_gemini:
        try:
            prompt = (
                f"Existing confirmed/draft profile: {existing}\n"
                f"New citizen input ({state['language']}): {raw_text}"
            )
            result = await asyncio.wait_for(
                _get_extract_agent().run(prompt),
                timeout=AI_TIMEOUT_SECONDS,
            )
            data = result.output.model_dump()
            raw_contradictions = data.pop("contradictions", [])
            contradictions: list[dict[str, Any]] = []
            for item in raw_contradictions:
                if isinstance(item, dict) and "field" in item:
                    contradictions.append(item)
                else:
                    contradictions.append({
                        "field": "unknown",
                        "previous_value": None,
                        "new_value": None,
                        "source_turn": "current_input",
                        "reason": str(item),
                    })
            merged = dict(existing)
            for k, v in data.items():
                if v is not None:
                    if k in existing and existing[k] is not None and existing[k] != v:
                        if not any(c.get("field") == k for c in contradictions):
                            contradictions.append({
                                "field": k,
                                "previous_value": existing[k],
                                "new_value": v,
                                "source_turn": "current_input",
                                "reason": f"Field '{k}' changed from '{existing[k]}' to '{v}'.",
                            })
                    merged[k] = v
            for field in (*CORE_PROFILE_FIELDS, "state", "aadhaar_bank_seeded"):
                merged.setdefault(field, None)
            missing = [f for f in CORE_PROFILE_FIELDS if merged.get(f) is None]
            return {
                "extracted_profile": merged,
                "contradictions": contradictions,
                "missing_fields": missing,
                "ai_mode": "gemini",
            }
        except Exception as exc:
            logger.warning(
                "Gemini intake extraction failed (%s: %s); falling back to deterministic extractor.",
                type(exc).__name__,
                exc,
            )
    else:
        logger.warning(
            "GOOGLE_API_KEY missing or placeholder; using deterministic fallback extractor."
        )

    merged, contradictions = _deterministic_rule_extract(raw_text, existing)
    missing = [f for f in CORE_PROFILE_FIELDS if merged.get(f) is None]
    return {
        "extracted_profile": merged,
        "contradictions": contradictions,
        "missing_fields": missing,
        "ai_mode": "fallback",
    }


async def _node_generate_followup(state: IntakeState) -> dict[str, Any]:
    missing = state.get("missing_fields", [])
    contradictions = state.get("contradictions", [])
    language = state.get("language", "en")

    if not missing and not contradictions:
        return {"follow_up_questions": []}

    if state.get("ai_mode") == "gemini":
        try:
            prompt = (
                f"Target language: {language}\n"
                f"Missing fields: {missing}\n"
                f"Contradictions: {contradictions}"
            )
            result = await asyncio.wait_for(
                _get_followup_agent().run(prompt),
                timeout=AI_TIMEOUT_SECONDS,
            )
            questions = result.output.questions[:3]
            if questions:
                return {"follow_up_questions": questions}
        except Exception as exc:
            logger.warning(
                "Gemini follow-up generation failed (%s: %s); falling back to template follow-ups.",
                type(exc).__name__,
                exc,
            )
            return {
                "follow_up_questions": _template_followups(missing, contradictions, language),
                "ai_mode": "fallback",
            }

    return {"follow_up_questions": _template_followups(missing, contradictions, language)}


def _build_intake_graph():
    builder = StateGraph(IntakeState)
    builder.add_node("extract_facts", _node_extract_facts)
    builder.add_node("generate_followup", _node_generate_followup)
    builder.add_edge(START, "extract_facts")
    builder.add_edge("extract_facts", "generate_followup")
    builder.add_edge("generate_followup", END)
    return builder.compile()


_INTAKE_GRAPH = _build_intake_graph()


async def run_intake_pipeline(
    raw_text: str,
    language: str = "en",
    existing_profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    initial_state: IntakeState = {
        "raw_text": raw_text,
        "language": language,
        "existing_profile": existing_profile or {},
        "extracted_profile": {},
        "contradictions": [],
        "missing_fields": [],
        "follow_up_questions": [],
        "ai_mode": "fallback",
    }
    final_state = await _INTAKE_GRAPH.ainvoke(initial_state)
    return {
        "extracted_profile": final_state["extracted_profile"],
        "missing_fields": final_state["missing_fields"],
        "follow_up_questions": final_state["follow_up_questions"],
        "contradictions": final_state["contradictions"],
        "ai_mode": final_state["ai_mode"],
    }


def _template_translate_evaluations(
    evaluations: list[dict[str, Any]],
    language: str,
) -> list[dict[str, Any]]:
    status_labels = {
        "hi": {
            "ELIGIBLE": "पात्र",
            "INELIGIBLE": "अपात्र",
            "INCOMPLETE": "अधूरा",
            "CONFLICT": "विरोधाभास",
        },
        "mr": {
            "ELIGIBLE": "पात्र",
            "INELIGIBLE": "अपात्र",
            "INCOMPLETE": "अपूर्ण",
            "CONFLICT": "विरोधाभास",
        },
    }
    if language not in status_labels:
        return evaluations

    translated: list[dict[str, Any]] = []
    for ev in evaluations:
        ev_copy = dict(ev)
        clause_ids = ", ".join(c["clause_id"] for c in ev.get("citations", []))
        st_local = status_labels[language].get(ev["status"], ev["status"])
        if language == "hi":
            ev_copy["plain_language_summary"] = (
                f"[{st_local}] {ev['scheme_name']} (नियम: {clause_ids}) — {ev['plain_language_summary']}"
            )
        else:
            ev_copy["plain_language_summary"] = (
                f"[{st_local}] {ev['scheme_name']} (नियम: {clause_ids}) — {ev['plain_language_summary']}"
            )
        translated.append(ev_copy)
    return translated


async def translate_verdicts(
    evaluations: list[dict[str, Any]],
    language: str = "en",
) -> tuple[list[dict[str, Any]], Literal["gemini", "fallback"]]:
    """
    Rewrite already-computed deterministic verdicts into plain local language.
    NEVER alters status, citations, missing_fields, or conflicts.
    """
    if language == "en":
        return evaluations, "fallback"

    use_gemini = _has_valid_api_key()
    if use_gemini:
        try:
            payload = [
                {
                    "scheme_id": e["scheme_id"],
                    "scheme_name": e["scheme_name"],
                    "status": e["status"],
                    "clause_ids": [c["clause_id"] for c in e.get("citations", [])],
                    "plain_language_summary": e["plain_language_summary"],
                }
                for e in evaluations
            ]
            prompt = f"Target language: {language}\nVerdicts: {payload}"
            result = await asyncio.wait_for(
                _get_translate_agent().run(prompt),
                timeout=AI_TIMEOUT_SECONDS,
            )
            summaries = result.output.summaries
            updated: list[dict[str, Any]] = []
            for e in evaluations:
                e_copy = dict(e)
                if e["scheme_id"] in summaries:
                    e_copy["plain_language_summary"] = summaries[e["scheme_id"]]
                updated.append(e_copy)
            return updated, "gemini"
        except Exception as exc:
            logger.warning(
                "Gemini verdict translation failed (%s: %s); falling back to template translation.",
                type(exc).__name__,
                exc,
            )

    return _template_translate_evaluations(evaluations, language), "fallback"
