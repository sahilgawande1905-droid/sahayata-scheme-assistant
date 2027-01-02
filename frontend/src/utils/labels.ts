import type { LanguageCode, OverrideReasonCode } from '../types/api';

type LocalizedText = Record<LanguageCode, string>;

const FIELD_LABELS: Record<string, LocalizedText> = {
  age: {
    en: 'Age',
    hi: 'उम्र',
    mr: 'वय',
  },
  gender: {
    en: 'Gender',
    hi: 'लिंग',
    mr: 'लिंग',
  },
  marital_status: {
    en: 'Marital status',
    hi: 'वैवाहिक स्थिति',
    mr: 'वैवाहिक स्थिती',
  },
  state: {
    en: 'State',
    hi: 'राज्य',
    mr: 'राज्य',
  },
  residence_type: {
    en: 'Home area (village or city)',
    hi: 'निवास क्षेत्र (गाँव या शहर)',
    mr: 'निवास क्षेत्र (गाव किंवा शहर)',
  },
  annual_income_inr: {
    en: 'Annual family income',
    hi: 'वार्षिक पारिवारिक आय',
    mr: 'वार्षिक कौटुंबिक उत्पन्न',
  },
  bpl_card_holder: {
    en: 'Below Poverty Line (BPL) card',
    hi: 'बीपीएल (गरीबी रेखा से नीचे) कार्ड',
    mr: 'बीपीएल (दारिद्र्यरेषेखालील) कार्ड',
  },
  occupation: {
    en: 'Main work / occupation',
    hi: 'मुख्य व्यवसाय',
    mr: 'मुख्य व्यवसाय',
  },
  social_category: {
    en: 'Social category',
    hi: 'सामाजिक वर्ग',
    mr: 'सामाजिक प्रवर्ग',
  },
  attendance_pct: {
    en: 'School / college attendance (%)',
    hi: 'स्कूल / कॉलेज उपस्थिति (%)',
    mr: 'शाळा / महाविद्यालय उपस्थिती (%)',
  },
  owns_pucca_house: {
    en: 'Owns a permanent (pucca) house',
    hi: 'पक्का मकान है या नहीं',
    mr: 'पक्के घर आहे का',
  },
  gram_sabha_priority: {
    en: 'Gram Sabha housing priority list',
    hi: 'ग्राम सभा आवास प्राथमिकता सूची',
    mr: 'ग्रामसभा घरकुल प्राधान्य यादी',
  },
  owns_cultivable_land: {
    en: 'Owns cultivable farmland',
    hi: 'खेती योग्य ज़मीन',
    mr: 'शेतीयोग्य जमीन',
  },
  income_tax_payer: {
    en: 'Income-tax payer',
    hi: 'आयकर दाता',
    mr: 'आयकर भरणारे',
  },
  is_pregnant_or_lactating: {
    en: 'Pregnant or lactating mother',
    hi: 'गर्भवती या स्तनपान कराने वाली माता',
    mr: 'गरोदर किंवा स्तनपान करणारी माता',
  },
  skill_center_enrolled: {
    en: 'Enrolled in a skill center',
    hi: 'कौशल केंद्र में नामांकन',
    mr: 'कौशल्य केंद्रात नोंदणी',
  },
  aadhaar_bank_seeded: {
    en: 'Aadhaar linked to bank account',
    hi: 'आधार बैंक खाते से जुड़ा है',
    mr: 'आधार बँक खात्याशी जोडलेले आहे',
  },
  bank_account_status: {
    en: 'Bank account status',
    hi: 'बैंक खाते की स्थिति',
    mr: 'बँक खात्याची स्थिती',
  },
  expired_certificates: {
    en: 'Expired certificates',
    hi: 'समाप्त हो चुके प्रमाणपत्र',
    mr: 'मुदत संपलेली प्रमाणपत्रे',
  },
  income_cert_days_old: {
    en: 'Age of income certificate (days)',
    hi: 'आय प्रमाणपत्र की आयु (दिन)',
    mr: 'उत्पन्न प्रमाणपत्राचे वय (दिवस)',
  },
  name_dob_mismatch: {
    en: 'Name or birth date mismatch',
    hi: 'नाम या जन्म तिथि में अंतर',
    mr: 'नाव किंवा जन्मतारखेतील तफावत',
  },
  application_record_id: {
    en: 'Saved application reference',
    hi: 'आवेदन संदर्भ संख्या',
    mr: 'अर्ज संदर्भ क्रमांक',
  },
};

const VALUE_LABELS: Record<string, LocalizedText> = {
  true: { en: 'Yes', hi: 'हाँ', mr: 'होय' },
  false: { en: 'No', hi: 'नहीं', mr: 'नाही' },
  rural: { en: 'Village (Rural)', hi: 'गाँव (ग्रामीण)', mr: 'गाव (ग्रामीण)' },
  urban: { en: 'City (Urban)', hi: 'शहर (शहरी)', mr: 'शहर (शहरी)' },
  female: { en: 'Female', hi: 'महिला', mr: 'महिला' },
  male: { en: 'Male', hi: 'पुरुष', mr: 'पुरुष' },
  other: { en: 'Other', hi: 'अन्य', mr: 'इतर' },
  widow: { en: 'Widow', hi: 'विधवा', mr: 'विधवा' },
  married: { en: 'Married', hi: 'विवाहित', mr: 'विवाहित' },
  single: { en: 'Single', hi: 'अविवाहित', mr: 'अविवाहित' },
  divorced: { en: 'Divorced', hi: 'तलाकशुदा', mr: 'घटस्फोटित' },
  unemployed: { en: 'Unemployed', hi: 'बेरोज़गार', mr: 'बेरोजगार' },
  farmer: { en: 'Farmer', hi: 'किसान', mr: 'शेतकरी' },
  student: { en: 'Student', hi: 'छात्र / छात्रा', mr: 'विद्यार्थी' },
  self_employed: { en: 'Self-Employed', hi: 'स्वरोज़गार', mr: 'स्वयंरोजगार' },
  salaried: { en: 'Salaried', hi: 'वेतनभोगी', mr: 'पगारदार' },
  general: { en: 'General', hi: 'सामान्य', mr: 'सर्वसाधारण' },
};

const OUTCOME_LABELS: Record<string, LocalizedText> = {
  PASS: { en: 'Met', hi: 'पूरा हुआ', mr: 'पूर्ण' },
  FAIL: { en: 'Not met', hi: 'पूरा नहीं', mr: 'पूर्ण नाही' },
  MISSING: { en: 'Needs answer', hi: 'जानकारी अधूरी', mr: 'माहिती अपूर्ण' },
  CONFLICT: { en: 'Needs check', hi: 'जांच आवश्यक', mr: 'तपासणी आवश्यक' },
};

const DOC_LABELS: Record<string, LocalizedText> = {
  DOC_AADHAAR: {
    en: 'Aadhaar Card',
    hi: 'आधार कार्ड',
    mr: 'आधार कार्ड',
  },
  DOC_BANK_SEED: {
    en: 'Aadhaar-Bank NPCI Seeding Confirmation',
    hi: 'आधार-बैंक एनपीसीआई सीडिंग पुष्टि',
    mr: 'आधार-बँक एनपीसीआई सीडिंग पुष्टी',
  },
  DOC_DOMICILE: {
    en: 'Domicile / Residence Certificate',
    hi: 'निवास प्रमाणपत्र',
    mr: 'अधिवास / रहिवासी दाखला',
  },
  DOC_INCOME_CERT: {
    en: 'Annual Family Income Certificate',
    hi: 'वार्षिक पारिवारिक आय प्रमाणपत्र',
    mr: 'वार्षिक कौटुंबिक उत्पन्न प्रमाणपत्र',
  },
  DOC_CASTE_CERT: {
    en: 'Caste / Category Certificate',
    hi: 'जाति प्रमाणपत्र',
    mr: 'जात प्रमाणपत्र',
  },
  DOC_BPL_CARD: {
    en: 'BPL Ration Card',
    hi: 'बीपीएल राशन कार्ड',
    mr: 'बीपीएल रेशन कार्ड',
  },
  DOC_DEATH_CERT: {
    en: 'Spouse Death Certificate',
    hi: 'जीवनसाथी मृत्यु प्रमाणपत्र',
    mr: 'जोडीदाराचे मृत्यू प्रमाणपत्र',
  },
  DOC_WIDOW_CERT: {
    en: 'Widowhood / Destitute Certificate',
    hi: 'विधवा प्रमाणपत्र',
    mr: 'विधवा / निराधार प्रमाणपत्र',
  },
  DOC_AGE_PROOF: {
    en: 'Age / Birth Proof Certificate',
    hi: 'आयु / जन्म प्रमाणपत्र',
    mr: 'वय / जन्म दाखला',
  },
  DOC_BONAFIDE: {
    en: 'Bonafide Student & Attendance Certificate',
    hi: 'बोनाफाइड एवं उपस्थिति प्रमाणपत्र',
    mr: 'बोनाफाईड व उपस्थिती प्रमाणपत्र',
  },
  DOC_LAND_RECORD: {
    en: '7/12 Extract / Land Ownership Record',
    hi: '7/12 खतौनी / भूमि अभिलेख',
    mr: '७/१२ उतारा / जमीन नोंद',
  },
  DOC_LAND_OR_HOUSING_DECL: {
    en: 'Kutcha House / No-Pucca-House Declaration',
    hi: 'कच्चा मकान / पक्का मकान न होने का घोषणापत्र',
    mr: 'कच्चे घर / पक्के घर नसल्याचे घोषणापत्र',
  },
  DOC_MCP_CARD: {
    en: 'Mother & Child Protection (MCP) Card',
    hi: 'मातृ एवं शिशु सुरक्षा (MCP) कार्ड',
    mr: 'माता व बाल संरक्षण (MCP) कार्ड',
  },
};

export const OVERRIDE_REASON_OPTIONS: readonly OverrideReasonCode[] = [
  'VERIFIED_PHYSICAL_DOC',
  'CORRECTED_TYPO',
  'RESOLVED_CONFLICT_WITH_CITIZEN',
  'UPDATED_COUNTER_DETAIL',
];

const OVERRIDE_REASON_LABELS: Record<OverrideReasonCode, LocalizedText> = {
  VERIFIED_PHYSICAL_DOC: {
    en: 'Verified physical document at counter',
    hi: 'काउंटर पर मूल दस्तावेज़ सत्यापित किया गया',
    mr: 'काउंटरवर मूळ कागदपत्र पडताळले',
  },
  CORRECTED_TYPO: {
    en: 'Corrected typing or entry mistake',
    hi: 'टाइपिंग या प्रविष्टि त्रुटि सुधारी',
    mr: 'टायपिंग किंवा नोंदीची चूक दुरुस्त केली',
  },
  RESOLVED_CONFLICT_WITH_CITIZEN: {
    en: 'Resolved conflicting detail with citizen',
    hi: 'नागरिक के साथ विरोधाभास सुलझाया',
    mr: 'नागरिकासोबत तफावत सोडवली',
  },
  UPDATED_COUNTER_DETAIL: {
    en: 'Updated detail at CSC counter',
    hi: 'सीएससी काउंटर पर विवरण अपडेट किया',
    mr: 'सीएससी काउंटरवर तपशील अद्ययावत केला',
  },
};

export function normalizeLang(lang: string | undefined): LanguageCode {
  if (lang?.startsWith('hi')) return 'hi';
  if (lang?.startsWith('mr')) return 'mr';
  return 'en';
}

function humanizeKey(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/** Map a backend field key to a plain-language label in EN, HI, or MR. */
export function getFieldLabel(field: string, lang?: string): string {
  const code = normalizeLang(lang);
  const entry = FIELD_LABELS[field];
  if (entry) return entry[code];
  return humanizeKey(field);
}

/** Map a field value (boolean, enum, or number) to a plain-language display string. */
export function formatFieldValue(value: unknown, lang?: string): string {
  const code = normalizeLang(lang);
  if (value === null || value === undefined || value === '') {
    return code === 'hi' ? 'अज्ञात' : code === 'mr' ? 'माहित नाही' : 'Not specified';
  }
  const key = String(value);
  const entry = VALUE_LABELS[key.toLowerCase()];
  if (entry) return entry[code];
  if (typeof value === 'number') {
    return value.toLocaleString('en-IN');
  }
  return key;
}

/** Map a rule outcome code to a plain-language label. */
export function getOutcomeLabel(outcome: string, lang?: string): string {
  const code = normalizeLang(lang);
  return OUTCOME_LABELS[outcome]?.[code] ?? outcome;
}

function formatInrAmount(numStr: string): string {
  const cleaned = numStr.replace(/,/g, '');
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? `₹${n.toLocaleString('en-IN')}` : numStr;
}

function attachPercentToAttendanceClause(clause: string): string {
  return clause.replace(
    /\b(is|minimum|limit|below|above)\s+(\d+(?:\.\d+)?)\b(?!%)/gi,
    '$1 $2%'
  );
}

/** Replace raw backend field keys and Python literals in explanatory text with plain language. */
export function formatPlainLanguageText(text: string, lang?: string): string {
  const code = normalizeLang(lang);
  let out = text;

  // Strip double punctuation like `.;` or `..`
  out = out.replace(/\.+\s*;/g, ';').replace(/\.{2,}/g, '.');

  // Replace `INR 123456.50` cleanly before key translation
  out = out.replace(/\bINR\s+(\d[\d,]*(?:\.\d+)?)\b/gi, (_m, num: string) =>
    formatInrAmount(num)
  );

  // Format currency amounts inside annual_income_inr clauses without breaking decimals
  out = out.replace(
    /\bannual_income_inr\b([^.;]*)/g,
    (_m, rest: string) =>
      `annual_income_inr${rest.replace(/\b\d[\d,]*(?:\.\d+)?\b/g, (numStr) => formatInrAmount(numStr))}`
  );

  // Attach `%` only to threshold/value numbers inside attendance_pct clauses (never generic deltas after `by`)
  out = out.replace(
    /\battendance_pct\b([^.;]*)/g,
    (_m, rest: string) => `attendance_pct${attachPercentToAttendanceClause(rest)}`
  );

  // Replace quoted or unquoted `field=value` pairs (e.g. 'is_pregnant_or_lactating=True')
  out = out.replace(
    /'?([a-z][a-z0-9_]*)=([A-Za-z0-9_.-]+)'?/g,
    (_m, field: string, rawVal: string) =>
      `${getFieldLabel(field, lang)}: ${formatFieldValue(rawVal, lang)}`
  );

  // Replace numeric range literals like [40, 79] -> 40–79
  out = out.replace(/\[(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\]/g, '$1–$2');

  // Replace Python list literals like ['SC', 'ST', 'OBC', 'EWS']
  out = out.replace(/\[([^\[\]]+)\]/g, (_m, inner: string) => {
    const parts = inner
      .split(',')
      .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
      .map((item) => formatFieldValue(item, lang));
    if (parts.length <= 1) return parts.join('');
    const conj = code === 'hi' ? 'या' : code === 'mr' ? 'किंवा' : 'or';
    return `${parts.slice(0, -1).join(', ')}, ${conj} ${parts[parts.length - 1]}`;
  });

  // Replace all known snake_case field keys longest-first
  const sortedKeys = Object.keys(FIELD_LABELS).sort((a, b) => b.length - a.length);
  if (sortedKeys.length > 0) {
    const keyRe = new RegExp(`\\b(${sortedKeys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'g');
    out = out.replace(keyRe, (k) => getFieldLabel(k, lang));
  }

  // Replace quoted Python/enum literals like 'True', 'False', 'urban', 'rural', 'self_employed', 'GENERAL'
  out = out.replace(/'([^']+)'/g, (_m, inner: string) => {
    const lower = inner.toLowerCase();
    if (VALUE_LABELS[lower]) {
      return VALUE_LABELS[lower][code];
    }
    if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(inner)) {
      return humanizeKey(inner);
    }
    return inner;
  });

  // Catch any remaining unquoted snake_case tokens
  out = out.replace(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/g, (token) => {
    const lower = token.toLowerCase();
    if (VALUE_LABELS[lower]) return VALUE_LABELS[lower][code];
    return humanizeKey(token);
  });

  return out;
}

/** Replace any raw backend field key or Python literal inside backend gap text with plain language. */
export function formatGapSummary(gapSummary: string, field: string, lang?: string): string {
  let formatted = formatPlainLanguageText(gapSummary, lang);
  if (field && formatted.includes(field)) {
    formatted = formatted.split(field).join(getFieldLabel(field, lang));
  }
  if (field === 'annual_income_inr') {
    formatted = formatted.replace(/(₹\s*)?\b\d[\d,]*(?:\.\d+)?\b/g, (match, prefix?: string) => {
      if (prefix) return match;
      return formatInrAmount(match);
    });
  }
  if (field === 'attendance_pct') {
    formatted = attachPercentToAttendanceClause(formatted);
  }
  return formatted;
}

/** Format a synthetic sample profile identifier for display in Quality Scorecard. */
export function formatSampleProfileId(personaId: string, lang?: string): string {
  const code = normalizeLang(lang);
  const numMatch = /(\d+)$/.exec(personaId);
  const num = numMatch ? Number.parseInt(numMatch[1], 10) : null;
  if (num !== null && Number.isFinite(num)) {
    if (code === 'hi') return `नमूना प्रोफ़ाइल #${num}`;
    if (code === 'mr') return `नमुना प्रोफाइल #${num}`;
    return `Sample Profile #${num}`;
  }
  return humanizeKey(personaId);
}

/** Map a seeded DOC_* identifier to a localized document name. */
export function getDocLabel(docId: string, lang?: string): string {
  const code = normalizeLang(lang);
  return DOC_LABELS[docId]?.[code] ?? humanizeKey(docId.replace(/^DOC_/, ''));
}

/** Map an operator amendment reason code to a localized label. */
export function getOverrideReasonLabel(reasonCode: string, lang?: string): string {
  const code = normalizeLang(lang);
  if (reasonCode in OVERRIDE_REASON_LABELS) {
    return OVERRIDE_REASON_LABELS[reasonCode as OverrideReasonCode][code];
  }
  return humanizeKey(reasonCode);
}

/** Format an ISO UTC timestamp cleanly in the active locale. */
export function formatAuditTimestamp(isoString: string, lang?: string): string {
  const code = normalizeLang(lang);
  const locale = code === 'hi' ? 'hi-IN' : code === 'mr' ? 'mr-IN' : 'en-IN';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}
