const saltySuppliers = ['707', '708', '752'];
const foodsSuppliers = ['1119_TODDY', '1119_TODDYNHO', '1119_QUAKER_KEROCOCO'];

export function closingEntityCode(value) {
  return String(value ?? '').trim().toUpperCase().replace(/^0+(?=\d+$)/, '');
}

export function closingNumber(value) {
  if (value === null || value === undefined ||
      (typeof value !== 'number' && (typeof value !== 'string' || !value.trim()))) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function closingAttainment(actual, target) {
  const value = closingNumber(actual);
  const goal = closingNumber(target);
  return value !== null && goal !== null && goal > 0 ? value * 100 / goal : null;
}

export function kilogramsToTonnes(value) {
  const kg = closingNumber(value);
  return kg === null ? null : kg / 1000;
}

function completeSum(values) {
  return values.every(v => v !== null) ? values.reduce((sum,v) => sum+v,0) : null;
}

function compactGoals(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = `${row.metrica}:${row.categoria}`;
    const value = closingNumber(row.valor ?? row.valor_ajuste);
    if (value !== null && value >= 0) map.set(key,value);
  }
  const get = (metric, category) => map.get(`${metric}:${category}`) ?? null;
  const saltyFat = get('FAT', 'total_elma') ?? completeSum(saltySuppliers.map(cat => get('FAT',cat)));
  const foodsFat = get('FAT', 'total_foods') ?? completeSum(foodsSuppliers.map(cat => get('FAT',cat)));
  const saltyVol = get('VOL', 'tonelada_elma');
  const foodsVol = get('VOL', 'tonelada_foods');

  return {
    Geral: {
      fat: get('FAT','pepsico_all') ?? completeSum([saltyFat, foodsFat]),
      ton: kilogramsToTonnes(completeSum([saltyVol, foodsVol]) ?? get('VOL','pepsico_all')),
      pos: get('POS','pepsico_all')
    },
    Salty: {fat: saltyFat, ton: kilogramsToTonnes(saltyVol), pos: get('POS','total_elma')},
    Foods: {fat: foodsFat, ton: kilogramsToTonnes(foodsVol), pos: get('POS','total_foods')},
  };
}

function mapsFrom(rows) {
  const buckets = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const code = closingEntityCode(row.codigo_entidade ?? row.codigo ?? row.codusur);
    if (!code) continue;
    if (!buckets.has(code)) buckets.set(code, []);
    buckets.get(code).push(row);
  }
  return new Map([...buckets].map(([code, bucket]) => [code, compactGoals(bucket)]));
}

export function buildClosingTargets(official, sellers) {
  const companyGoals = mapsFrom((Array.isArray(official) ? official : []).filter(r => r.nivel === 'empresa'));
  return {
    company: companyGoals.get('GV') ?? (companyGoals.size === 1 ? companyGoals.values().next().value : null),
    sellerTargets: mapsFrom(sellers),
  };
}

export function buildClosingBranchTargets(payload) {
  const companies = mapsFrom(payload?.branch);
  return {
    branch: companies.get('GV') ?? (companies.size === 1 ? companies.values().next().value : null),
    supervisors: mapsFrom(payload?.supervisors),
  };
}

export function closingSupervisorBranch(row) {
  return String(row?.filial ?? row?.dimension?.split(' - ')[0] ?? '').trim();
}
