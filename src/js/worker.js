// Read cadastro headers independently of decorative titles and Excel display formats.
function clientHeaderKey(value) {
  return String(value ?? '').trim().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
function canonicalClientHeader(value) {
  const key = clientHeaderKey(value);
  if (['CODIGO', 'CODCLIENTE', 'CODCLI', 'CODIGOCLIENTE', 'CODIGOCLIENTES'].includes(key)) return 'Código';
  if (['RCA1', 'RCA', 'VENDEDOR1', 'VENDEDOR'].includes(key)) return 'RCA 1';
  if (['CLIENTE', 'NOMECLIENTE'].includes(key)) return 'Cliente';
  return String(value ?? '').trim();
}
function normalizeClientIdentifier(value, label, fileName, allowNamed = false) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (allowNamed && /^(?:AMERICANAS|INAT_[A-Z0-9_-]+)$/i.test(text)) return text.toUpperCase();
  if (!/^\d+(?:[.,]0+)?$/.test(text)) {
    throw new Error(`Arquivo '${fileName}': ${label} inválido (${text}). Confira o cadastro antes de enviar.`);
  }
  const number = Number(text.replace(',', '.'));
  if (!Number.isSafeInteger(number) || number < 0) throw new Error(`Arquivo '${fileName}': ${label} inválido.`);
  return String(number);
}
function normalizeClientRows(rows, fileName) {
  const result = [], seen = new Set();
  for (const source of rows) {
    if (!Object.values(source).some(v => v !== null && v !== undefined && String(v).trim() !== '')) continue;
    const row = {};
    for (const [header, value] of Object.entries(source)) row[canonicalClientHeader(header)] = value;
    const code = normalizeClientIdentifier(row['Código'], 'código do cliente', fileName);
    if (!code) throw new Error(`Arquivo '${fileName}': há uma linha de cadastro sem código de cliente.`);
    if (seen.has(code)) throw new Error(`Arquivo '${fileName}': código de cliente duplicado (${code}).`);
    seen.add(code);
    row['Código'] = code;
    if (Object.hasOwn(row, 'RCA 1')) row['RCA 1'] = normalizeClientIdentifier(row['RCA 1'], 'RCA 1', fileName, true);
    result.push(row);
  }
  if (!result.length) throw new Error(`Arquivo '${fileName}': nenhum cliente válido encontrado. O cadastro atual foi preservado.`);
  return result;
}
function readClientWorksheet(worksheet, fileName) {
  if (!worksheet || !worksheet['!ref']) throw new Error(`Arquivo '${fileName}': planilha de clientes vazia.`);
  const bounds = XLSX.utils.decode_range(worksheet['!ref']);
  const scan = XLSX.utils.sheet_to_json(worksheet, {
    header: 1, raw: true, defval: null, blankrows: true,
    range: { s: bounds.s, e: { r: Math.min(bounds.e.r, bounds.s.r + 29), c: bounds.e.c } },
  });
  const index = scan.findIndex(row => {
    const keys = row.map(canonicalClientHeader);
    return keys.includes('Código') && keys.some(k => ['CLIENTE', 'NOMECLIENTE', 'RAZAOSOCIAL', 'FANTASIA', 'NOMEFANTASIA'].includes(clientHeaderKey(k)));
  });
  if (index < 0) throw new Error(`Arquivo '${fileName}': cabeçalhos do cadastro não encontrados. São necessários Código e Cliente, Razão Social ou Fantasia.`);
  const headers = scan[index].map(canonicalClientHeader).filter(Boolean);
  if (new Set(headers).size !== headers.length) throw new Error(`Arquivo '${fileName}': existem cabeçalhos duplicados no cadastro.`);
  const rows = XLSX.utils.sheet_to_json(worksheet, { raw: true, defval: null, range: bounds.s.r + index });
  return normalizeClientRows(rows, fileName);
}

if (typeof self !== "undefined" && typeof self.importScripts === "function") {
  self.importScripts(
    "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js",
  );
}

// ⚡ Bolt Optimization: Memoize city name normalization to avoid expensive NFD and regex operations on repeated cities
const _cityCache = new Map();
function normalizeCityName(name) {
  if (!name) return "";
  const key = String(name);
  let val = _cityCache.get(key);
  if (val !== undefined) return val;
  val = key
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  _cityCache.set(key, val);
  return val;
}

// Match explicit contact headers. "Número" is a street number, never a phone.
function getClientContactField(row, aliases) {
  const columns = new Map(Object.keys(row).map((key) => [
    key.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toUpperCase().replace(/[^A-Z0-9]/g, ""), key,
  ]));
  let present = false;
  for (const alias of aliases) {
    const key = columns.get(alias);
    if (key === undefined) continue;
    present = true;
    const value = String(row[key] ?? "").trim();
    if (value && !/^(?:N\/?A|N\/?D|NULL|UNDEFINED|-|0)$/i.test(value)) {
      return { present, value };
    }
  }
  return { present, value: null };
}

function parseExcelDate(serial) {
  let days = serial;
  if (days > 60) days -= 1;
  return new Date(Math.round((days - 25568) * 86400 * 1000));
}

const isDigit = (code) => code >= 48 && code <= 57;

function createUTCDate(y, m, d) {
  let finalYear = y;
  // Fix 2-digit years if they ever appear (e.g., 26 -> 2026, 99 -> 1999, 0026 -> 2026)
  if (finalYear < 100) {
    finalYear += finalYear < 50 ? 2000 : 1900;
  }
  // Using Date.UTC to prevent timezone shift issues
  const dt = new Date(Date.UTC(finalYear, m - 1, d));
  return isNaN(dt.getTime()) ? null : dt;
}

function parseDate(dateString) {
  if (!dateString) return null;
  if (dateString instanceof Date)
    return !isNaN(dateString.getTime()) ? dateString : null;

  // Excel Serial Date (1900 format)
  if (typeof dateString === "number") {
    return parseExcelDate(dateString);
  }

  if (typeof dateString !== "string") return null;

  // Get only the date part before any space/time
  const str = dateString.trim().split(" ")[0];
  if (str.length === 0) return null;

  // Fast path for YYYY-MM-DD or DD/MM/YYYY
  if (str.length >= 10) {
    const c4 = str.charCodeAt(4);
    const c2 = str.charCodeAt(2);

    // yyyy-mm-dd ('-' is 45)
    if (c4 === 45 && str.charCodeAt(7) === 45) {
      if (
        isDigit(str.charCodeAt(0)) &&
        isDigit(str.charCodeAt(1)) &&
        isDigit(str.charCodeAt(2)) &&
        isDigit(str.charCodeAt(3)) &&
        isDigit(str.charCodeAt(5)) &&
        isDigit(str.charCodeAt(6)) &&
        isDigit(str.charCodeAt(8)) &&
        isDigit(str.charCodeAt(9))
      ) {
        const y =
          (str.charCodeAt(0) - 48) * 1000 +
          (str.charCodeAt(1) - 48) * 100 +
          (str.charCodeAt(2) - 48) * 10 +
          (str.charCodeAt(3) - 48);
        const m = (str.charCodeAt(5) - 48) * 10 + (str.charCodeAt(6) - 48);
        const d = (str.charCodeAt(8) - 48) * 10 + (str.charCodeAt(9) - 48);
        return createUTCDate(y, m, d);
      }
    }
    // dd/mm/yyyy or dd-mm-yyyy ('/' is 47, '-' is 45)
    else if (
      (c2 === 47 || c2 === 45) &&
      (str.charCodeAt(5) === 47 || str.charCodeAt(5) === 45)
    ) {
      if (
        isDigit(str.charCodeAt(0)) &&
        isDigit(str.charCodeAt(1)) &&
        isDigit(str.charCodeAt(3)) &&
        isDigit(str.charCodeAt(4)) &&
        isDigit(str.charCodeAt(6)) &&
        isDigit(str.charCodeAt(7)) &&
        isDigit(str.charCodeAt(8)) &&
        isDigit(str.charCodeAt(9))
      ) {
        let d = (str.charCodeAt(0) - 48) * 10 + (str.charCodeAt(1) - 48);
        let m = (str.charCodeAt(3) - 48) * 10 + (str.charCodeAt(4) - 48);
        const y =
          (str.charCodeAt(6) - 48) * 1000 +
          (str.charCodeAt(7) - 48) * 100 +
          (str.charCodeAt(8) - 48) * 10 +
          (str.charCodeAt(9) - 48);

        if (m > 12 && d <= 12) {
          const temp = m;
          m = d;
          d = temp;
        }

        return createUTCDate(y, m, d);
      }
    }
  }

  // Check DD/MM/YYYY or DD-MM-YYYY (fallback)
  const strPart = str.substring(0, 10); // Extract date part only, ignore time if any
  const parts = strPart.split(/[\/\-]/);

  if (parts.length === 3) {
    let day, month, year;

    // Assume DD/MM/YYYY if the first part is clearly a day (or standard BR format)
    // If year is first (YYYY-MM-DD), the first part will have length 4
    if (parts[0].length === 4) {
      year = parts[0];
      month = parts[1];
      day = parts[2];
    } else {
      day = parts[0];
      month = parts[1];
      year = parts[2];
    }

    let y = parseInt(year, 10);
    let m = parseInt(month, 10);
    let d = parseInt(day, 10);

    // Se o mês for maior que 12 e o dia for menor ou igual a 12, as posições estão invertidas (MM/DD/YYYY)
    if (m > 12 && d <= 12) {
      const temp = m;
      m = d;
      d = temp;
    }

    // Validate parts
    if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
      return createUTCDate(y, m, d);
    }
  }

  const isoDate = new Date(dateString);
  return !isNaN(isoDate.getTime()) ? isoDate : null;
}

function parseBrazilianNumber(value) {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || !value) return 0;

  let cleaned = value;
  if (cleaned.indexOf("R$") !== -1) {
    cleaned = cleaned.replace(/R\$\s?/g, "");
  }
  cleaned = cleaned.trim();

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");

  // ⚡ Bolt Optimization: Fast path for pure numbers to avoid expensive regex operations
  if (lastComma === -1 && lastDot === -1) {
    const num = parseFloat(cleaned);
    return isNaN(num) ? 0 : num;
  }

  let numberString;
  if (lastComma > lastDot) {
    if (lastDot === -1) {
      numberString = cleaned.replace(",", ".");
    } else {
      numberString = cleaned.replace(/\./g, "").replace(",", ".");
    }
  } else if (lastDot > lastComma) {
    if (lastComma === -1) {
      numberString = cleaned;
    } else {
      numberString = cleaned.replace(/,/g, "");
    }
  } else {
    numberString = cleaned.replace(",", ".");
  }
  const number = parseFloat(numberString);
  return isNaN(number) ? 0 : number;
}

function isIbgeCode(value) {
  if (!value) return false;
  const str = String(value).trim();
  return /^\d{6,7}$/.test(str);
}

async function fetchIbgeMapping(timeoutMs = 8000) {
  const controller = new AbortController();
  let timer;
  try {
    // Bound both the request and body parsing: a stalled external service must
    // never stop the import. Keep original municipality codes on failure.
    const request = (async () => {
      const response = await fetch(
        "https://servicodados.ibge.gov.br/api/v1/localidades/municipios",
        { signal: controller.signal },
      );
      if (!response.ok) throw new Error("Falha ao buscar dados do IBGE");
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Resposta inválida do IBGE");
      const map = {};
      data.forEach((city) => {
        if (city.id && typeof city.nome === "string") {
          map[String(city.id)] = city.nome.toUpperCase();
        }
      });
      return map;
    })();
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("Tempo de consulta ao IBGE esgotado"));
        controller.abort();
      }, timeoutMs);
    });
    return await Promise.race([request, timeout]);
  } catch (e) {
    console.warn("Erro API IBGE; mantendo códigos de municípios:", e);
    return {};
  } finally {
    clearTimeout(timer);
  }
}

// Hashing Helper
const _hexMap = [];
for (let i = 0; i < 256; i++) {
  _hexMap[i] = i.toString(16).padStart(2, "0");
}
const _hashEncoder = new TextEncoder();

async function generateHash(row) {
  // Sort keys to ensure deterministic order
  const stringData = Object.keys(row)
    .sort()
    .map((k) => {
      const val = row[k];
      return val != null ? (val instanceof Date ? val.toISOString() : val) : "";
    })
    .join("|");

  // Delimiter to avoid boundary collisions
  const data = _hashEncoder.encode(stringData);
  const hashBuffer = await self.crypto.subtle.digest("SHA-256", data);
  const hashArray = new Uint8Array(hashBuffer);

  let hex = "";
  for (let i = 0; i < hashArray.length; i++) {
    hex += _hexMap[hashArray[i]];
  }
  return hex;
}

const readFile = (file, fileType) => {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve([]);
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        let jsonData;
        const data = event.target.result;
        if (file.name.toLowerCase().endsWith('.csv')) {
          let decodedData;
          try {
            decodedData = new TextDecoder("utf-8", { fatal: true }).decode(
              new Uint8Array(data),
            );
          } catch (e) {
            decodedData = new TextDecoder("iso-8859-1").decode(
              new Uint8Array(data),
            );
          }

          const lines = decodedData
            .split(/\r?\n/)
            .filter((line) => line.trim() !== "");
          if (lines.length < 1) {
            resolve([]);
            return;
          }

          const firstLine = lines[0];
          const delimiter = firstLine.includes(";") ? ";" : ",";
          const headers = lines
            .shift()
            .trim()
            .split(delimiter)
            .map((h) =>
              h
                .replace(/"/g, "")
                .trim()
                .replace(/^\uFEFF/, ""),
            );

          jsonData = lines.map((line) => {
            const values = line
              .split(delimiter)
              .map((v) => v.replace(/"/g, ""));
            let row = {};
            headers.forEach((header, index) => {
              row[header] = values[index] || null;
            });
            return row;
          });
        } else {
          const workbook = XLSX.read(new Uint8Array(data), { type: "array" });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          jsonData = fileType === 'clients' ? readClientWorksheet(worksheet, file.name) : XLSX.utils.sheet_to_json(worksheet, {
            raw: true,
            cellDates: true,
          });
        }
        if (fileType === 'clients' && file.name.toLowerCase().endsWith('.csv')) jsonData = normalizeClientRows(jsonData, file.name);
        resolve(jsonData);
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = () =>
      reject(new Error(`Erro ao ler o arquivo '${file.name}'.`));
    reader.readAsArrayBuffer(file);
  });
};

// Keep both historical supervisor codes under the same identity used by goals SQL.
// Preserve the codes: the chart consolidates 18 + 21 without duplicating sales.
function normalizeSupervisorIdentity(row) {
  const code = String(row["CODSUPERVISOR"] || "").trim();
  if (code === "18" || code === "21") {
    row["SUPERV"] = "RÔMULO AMADO DA";
  } else if (code === "12") {
    row["SUPERV"] = "TIAGO JOSÉ DE S";
  }
}

const processSalesData = (rawData, clientMap, productMasterMap) => {
  return rawData.map((rawRow) => {
    // Also covers supervisor codes introduced by attribution rules (e.g. vendor 190).
    normalizeSupervisorIdentity(rawRow);
    const clientInfo = clientMap.get(String(rawRow["CODCLI"]).trim()) || {};
    let vendorName = String(rawRow["NOME"] || "");
    let supervisorName = String(rawRow["SUPERV"] || "");
    let codUsur = String(rawRow["CODUSUR"] || "");
    const pedido = String(rawRow["NUMPED"] || rawRow["PEDIDO"] || "");
    if (supervisorName.trim().toUpperCase() === "OSÉAS SANTOS OL")
      supervisorName = "OSVALDO NUNES O";

    const supervisorUpper = (supervisorName || "").trim().toUpperCase();
    if (supervisorUpper === "BALCAO" || supervisorUpper === "BALCÃO")
      supervisorName = "BALCAO";

    let dtPed = rawRow["DTPED"];
    const dtSaida = rawRow["DTSAIDA"];
    let parsedDtPed = parseDate(dtPed);
    const parsedDtSaida = parseDate(dtSaida);

    // Correctly handle UTC methods since parseDate returns UTC-aligned Date objects now
    if (
      parsedDtPed &&
      parsedDtSaida &&
      (parsedDtPed.getUTCFullYear() < parsedDtSaida.getUTCFullYear() ||
        (parsedDtPed.getUTCFullYear() === parsedDtSaida.getUTCFullYear() &&
          parsedDtPed.getUTCMonth() < parsedDtSaida.getUTCMonth()))
    ) {
      dtPed = dtSaida;
      parsedDtPed = parsedDtSaida;
    }

    // Ensure final output string is YYYY-MM-DD
    const formattedDtPed = parsedDtPed
      ? parsedDtPed.toISOString().split("T")[0]
      : null;
    const formattedDtSaida = parsedDtSaida
      ? parsedDtSaida.toISOString().split("T")[0]
      : null;

    const productCode = String(rawRow["PRODUTO"] || "").trim();
    const qtdeMaster = productMasterMap.get(productCode) || 1;
    const qtVenda = parseInt(String(rawRow["QTVENDA"] || "0").trim(), 10);

    let filialValue = String(rawRow["FILIAL"] || "").trim();
    if (filialValue === "5") filialValue = "05";
    if (filialValue === "8") filialValue = "08";

    return {
      pedido: pedido,
      nome: vendorName,
      superv: supervisorName,
      produto: productCode,
      descricao: String(rawRow["DESCRICAO"] || ""),
      fornecedor: String(rawRow["FORNECEDOR"] || ""),
      observacaofor: String(rawRow["OBSERVACAOFOR"] || "").trim(),
      codfor: String(rawRow["CODFOR"] || "").trim(),
      codusur: codUsur,
      codcli: String(rawRow["CODCLI"] || "").trim(),
      cliente_nome:
        clientInfo.nomeCliente ||
        String(
          rawRow["CLIENTE"] ||
            rawRow["NOMECLIENTE"] ||
            rawRow["RAZAOSOCIAL"] ||
            "N/A",
        ).toUpperCase(),
      cidade:
        clientInfo.cidade ||
        (rawRow["MUNICIPIO"] ? normalizeCityName(rawRow["MUNICIPIO"]) : null),
      bairro:
        clientInfo.bairro || String(rawRow["BAIRRO"] || "N/A").toUpperCase(),
      qtvenda: qtVenda,
      vlvenda: parseBrazilianNumber(rawRow["VLVENDA"]),
      vlbonific: parseBrazilianNumber(rawRow["VLBONIFIC"]),
      vldevolucao: parseBrazilianNumber(rawRow["VLDEVOLUCAO"]),
      totpesoliq: parseBrazilianNumber(rawRow["TOTPESOLIQ"]),
      dtped: formattedDtPed,
      dtsaida: formattedDtSaida,
      // posicao: String(rawRow["POSICAO"] || ""), // REMOVED
      filial: filialValue,
      codsupervisor: String(rawRow["CODSUPERVISOR"] || "").trim(),
      tipovenda: String(rawRow["TIPOVENDA"] || "").trim(),
    };
  });
};

// ------------------------------------------------------------------
// METAS ESTRELAS PROCESSING
// ------------------------------------------------------------------
// Parse exact non-negative integers, including displayed Brazilian thousands separators.
// Missing cached formula results are invalid, not zero.
function estrelasInteger(value, label) {
  let number = value;
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) throw new Error(`Metas Estrelas: ${label} não informado.`);
    if (/^\d{1,3}(?:\.\d{3})+(?:,0+)?$/.test(s)) {
      number = Number(s.replace(/\./g, "").replace(",", "."));
    } else if (/^\d+(?:[.,]0+)?$/.test(s)) {
      number = Number(s.replace(",", "."));
    } else {
      throw new Error(`Metas Estrelas: ${label} inválido (${s}).`);
    }
  }
  if (!Number.isSafeInteger(number) || number < 0 || number > 2147483647) {
    throw new Error(`Metas Estrelas: ${label} deve ser um inteiro não negativo.`);
  }
  return number;
}

function processMetasEstrelas(data, mes, ano) {
  const results = [];
  const totals = new Map();
  const groups = new Map();
  const seen = new Set();
  const month = estrelasInteger(mes, "mês");
  const year = estrelasInteger(ano, "ano");
  if (month < 1 || month > 12 || year < 2000 || year > 9998) {
    throw new Error("Metas Estrelas: período inválido.");
  }

  const field = (row, name) => {
    const key = Object.keys(row).find(k => clientHeaderKey(k) === clientHeaderKey(name));
    return key === undefined ? undefined : row[key];
  };
  const parseDecimal = (val) => {
    if (!val) return 0;
    if (typeof val === "number") return val;
    return parseFloat(String(val).replace(",", ".")) || 0;
  };

  for (const row of data) {
    const rawBranch = String(field(row, "FILIAL") ?? "").trim().toUpperCase();
    if (!rawBranch) continue;
    const match = rawBranch.match(/^(?:(TOTAL)\s*(?:FILIAL\s*)?|FILIAL\s*)?(\d+)$/);
    if (!match) {
      // Decorative rows without a branch are ignored; ambiguous branch labels are not.
      if (/TOTAL/.test(rawBranch) && !/\d/.test(rawBranch)) continue;
      throw new Error(`Metas Estrelas: filial inválida (${rawBranch}).`);
    }
    const filial = estrelasInteger(match[2], "filial");
    if (!filial) throw new Error("Metas Estrelas: filial inválida.");
    if (match[1]) {
      if (totals.has(filial)) throw new Error(`Metas Estrelas: Total ${filial} duplicado.`);
      totals.set(filial, estrelasInteger(field(row, "Calibração Pos"), `meta total da filial ${filial}`));
      continue;
    }
    const code = estrelasInteger(field(row, "Cod"), `RCA da filial ${filial}`);
    if (!code) throw new Error(`Metas Estrelas: RCA inválido na filial ${filial}.`);
    const key = `${filial}/${code}`;
    if (seen.has(key)) throw new Error(`Metas Estrelas: RCA ${code} duplicado na filial ${filial}.`);
    seen.add(key);

    const result = {
      filial,
      cod_rca: code,
      calibracao_salty: parseDecimal(field(row, "Calibração Salty")),
      calibracao_foods: parseDecimal(field(row, "Calibração Foods")),
      calibracao_pos: estrelasInteger(field(row, "Calibração Pos"), `calibração do RCA ${code} (filial ${filial})`),
      mes: month,
      ano: year,
    };
    results.push(result);
    if (!groups.has(filial)) groups.set(filial, []);
    groups.get(filial).push({ result, weight: field(row, "Meta Pos Salty") });
  }

  if (!results.length) throw new Error("Metas Estrelas: nenhuma meta de vendedor encontrada.");
  for (const filial of totals.keys()) {
    if (!groups.has(filial)) throw new Error(`Metas Estrelas: Total ${filial} sem vendedores.`);
  }
  for (const [filial, entries] of groups) {
    if (!totals.has(filial)) {
      throw new Error(`Metas Estrelas: linha Total ${filial} ausente. Inclua a meta total de positivação para validar o rateio.`);
    }
    const target = totals.get(filial);
    const actual = entries.reduce((sum, entry) => sum + BigInt(entry.result.calibracao_pos), 0n);
    if (actual === BigInt(target)) continue; // Respect already reconciled/manual allocations.

    // Rebuild from the original Flash-based weights, never from rounded values.
    // Allocate the integer part, then award the remaining units to the greatest
    // fractional remainders (tie: smaller RCA). Exact integer arithmetic avoids
    // floating-point errors and preserves zero-weight sellers.
    const weights = entries.map(e => BigInt(estrelasInteger(e.weight, `Meta Pos Salty do RCA ${e.result.cod_rca} (filial ${filial})`)));
    const totalWeight = weights.reduce((sum, value) => sum + value, 0n);
    if (totalWeight === 0n && target > 0) {
      throw new Error(`Metas Estrelas: filial ${filial} tem meta positiva mas nenhuma base de rateio.`);
    }
    const shares = entries.map((entry, index) => {
      const numerator = BigInt(target) * weights[index];
      return {
        result: entry.result,
        units: totalWeight === 0n ? 0n : numerator / totalWeight,
        remainder: totalWeight === 0n ? 0n : numerator % totalWeight,
      };
    });
    const missing = BigInt(target) - shares.reduce((sum, share) => sum + share.units, 0n);
    const ranked = [...shares].sort((a, b) => a.remainder === b.remainder
      ? a.result.cod_rca - b.result.cod_rca
      : a.remainder > b.remainder ? -1 : 1);
    for (let i = 0; i < Number(missing); i++) ranked[i].units += 1n;
    for (const share of shares) share.result.calibracao_pos = Number(share.units);
    if (entries.reduce((sum, e) => sum + e.result.calibracao_pos, 0) !== target) {
      throw new Error(`Metas Estrelas: não foi possível reconciliar o Total ${filial}.`);
    }
  }
  return results;
}

function processLojaPerfeita(filesData, clientCnpjMap, clientsToInsert) {
  // Pre-process: Infer city by researcher for fallback
  const researcherCities = new Map();
  const getPesqVal = (row) => {
    for (const k in row) {
      if (k.toUpperCase().includes("PESQUISADOR"))
        return String(row[k] || "")
          .trim()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/\s+/g, "")
          .toLowerCase();
    }
    return "";
  };
  // 1. Build frequency map of cities per researcher based on KNOWN clients
  const combinedForInference = filesData.flat();
  combinedForInference.forEach((row) => {
    let cnpjRaw = null;
    for (const k in row) {
      if (k.toUpperCase().includes("CNPJ") || k.toUpperCase().includes("CPF")) {
        cnpjRaw = row[k];
        break;
      }
    }
    if (!cnpjRaw) return;
    let cnpjStr = String(cnpjRaw);
    if (typeof cnpjRaw === "number" && cnpjStr.includes("e")) {
      try {
        cnpjStr = cnpjRaw.toLocaleString("fullwide", { useGrouping: false });
      } catch (e) {}
    }
    const cnpjClean = cnpjStr.replace(/[^0-9]/g, "");

    let codCli = clientCnpjMap.get(cnpjClean);
    if (!codCli && cnpjClean.length <= 14)
      codCli = clientCnpjMap.get(cnpjClean.padStart(14, "0"));
    if (!codCli && cnpjClean.length <= 11)
      codCli = clientCnpjMap.get(cnpjClean.padStart(11, "0"));

    if (codCli) {
      const pesquisador = getPesqVal(row);
      if (pesquisador) {
        // Find the city for this codCli in clientsToInsert
        const clientInfo = clientsToInsert.find(
          (c) => c.codigo_cliente === codCli,
        );
        if (clientInfo && clientInfo.cidade) {
          if (!researcherCities.has(pesquisador))
            researcherCities.set(pesquisador, new Map());
          const cityCounts = researcherCities.get(pesquisador);
          cityCounts.set(
            clientInfo.cidade,
            (cityCounts.get(clientInfo.cidade) || 0) + 1,
          );
        }
      }
    }
  });

  // 2. Resolve to most frequent city per researcher
  const bestCityByResearcher = new Map();
  for (const [pesq, cityCounts] of researcherCities.entries()) {
    let bestCity = "INTV";
    let maxCount = 0;
    for (const [city, count] of cityCounts.entries()) {
      if (count > maxCount) {
        maxCount = count;
        bestCity = city;
      }
    }
    bestCityByResearcher.set(pesq, bestCity);
  }

  const combined = filesData.flat();
  const finalData = [];
  const uniqueClientsFound = new Set();

  // Month names in Portuguese
  const monthsPT = [
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
  ];

  // Helper to format date to "Month of Year"
  const formatMonthYear = (val) => {
    if (!val) return { text: "", mes: null, ano: null };
    let dateObj = null;

    // Try standard global parseDate first, as it handles Excel Serial Dates (numbers)
    // and standard strings like "01/06/2026" perfectly.
    dateObj = parseDate(val);

    // If it fails, fallback to the manual string matching for "abril de 2026"
    if (!dateObj && typeof val === "string") {
      const strVal = val.trim().toLowerCase();
      let foundMonth = -1;
      let foundYear = null;

      const yearMatch = strVal.match(/\d{4}/);
      if (yearMatch) foundYear = parseInt(yearMatch[0], 10);

      for (let i = 0; i < monthsPT.length; i++) {
        if (strVal.includes(monthsPT[i])) {
          foundMonth = i;
          break;
        }
      }

      if (foundMonth !== -1 && foundYear) {
        dateObj = new Date(Date.UTC(foundYear, foundMonth, 1));
      }
    }

    if (dateObj && !isNaN(dateObj.getTime())) {
      const m = dateObj.getUTCMonth();
      const y = dateObj.getUTCFullYear();
      return { text: `${monthsPT[m]} de ${y}`, mes: m + 1, ano: y };
    }

    // Fallback for totally unparseable string
    const fallbackStr = String(val).trim();
    return { text: fallbackStr, mes: null, ano: null };
  };

  const matchedKeysCache = new Map();
  const searchedKeyParts = new Set();
  const allKnownKeys = new Set();

  let lastProcessedRow = null;

  const getVal = (row, keyPart) => {
    if (!row) return undefined;
    // 1. Direct match (fastest path)
    if (row[keyPart] !== undefined) return row[keyPart];

    // 2. Cached actual keys match
    let matched = matchedKeysCache.get(keyPart);
    if (matched) {
      for (const m of matched) {
        if (row[m] !== undefined) return row[m];
      }
    }

    // 3. Fast exit for known missing keys
    if (row !== lastProcessedRow) {
      let hasNewKeys = false;
      for (const k in row) {
        if (!allKnownKeys.has(k)) {
          allKnownKeys.add(k);
          hasNewKeys = true;
        }
      }

      if (hasNewKeys) {
        searchedKeyParts.clear();
      }
      lastProcessedRow = row;
    }

    if (searchedKeyParts.has(keyPart)) {
      return undefined;
    }

    // 4. Slow search for new match
    const keyUpper = keyPart.toUpperCase();
    let matchExact = null;
    let matchIncludes = null;

    for (const k in row) {
      const kUpper = k.toUpperCase();
      if (k.trim().toUpperCase() === keyUpper) {
        matchExact = k;
        break;
      } else if (!matchIncludes && kUpper.includes(keyUpper)) {
        matchIncludes = k;
      }
    }

    let match = matchExact || matchIncludes;

    if (match) {
      if (!matched) {
        matched = new Set();
        matchedKeysCache.set(keyPart, matched);
      }
      matched.add(match);
      return row[match];
    }

    // Mark this keyPart as thoroughly searched with current known keys
    searchedKeyParts.add(keyPart);
    return undefined;
  };

  combined.forEach((row) => {
    const cnpjRaw = getVal(row, "CNPJ") || getVal(row, "CPF");
    if (!cnpjRaw) return;

    let cnpjStr = String(cnpjRaw);
    if (typeof cnpjRaw === "number" && cnpjStr.includes("e")) {
      try {
        cnpjStr = cnpjRaw.toLocaleString("fullwide", { useGrouping: false });
      } catch (e) {}
    }
    const cnpjClean = cnpjStr.replace(/[^0-9]/g, "");

    let codCli = clientCnpjMap.get(cnpjClean);
    let finalCnpj = cnpjClean;

    if (!codCli && cnpjClean.length <= 14) {
      const padded14 = cnpjClean.padStart(14, "0");
      const match14 = clientCnpjMap.get(padded14);
      if (match14) {
        codCli = match14;
        finalCnpj = padded14;
      }
    }

    if (!codCli && cnpjClean.length <= 11) {
      const padded11 = cnpjClean.padStart(11, "0");
      const match11 = clientCnpjMap.get(padded11);
      if (match11) {
        codCli = match11;
        finalCnpj = padded11;
      }
    }

    const pesquisador = String(getVal(row, "Pesquisador") || "")
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, "")
      .toLowerCase();

    // If still no codCli, we handle it as INTV
    if (!codCli) {
      // Extract client name from PDV column
      const pdvRaw = String(
        getVal(row, "PDV") ||
          getVal(row, "Nome") ||
          getVal(row, "Cliente") ||
          "Cliente Desconhecido",
      );
      let clientName = pdvRaw;
      // Remove ending " - CNPJ" if exists (e.g. "LOJA ZEZINHO - 61.668.440/0001-06")
      const dashIndex = pdvRaw.lastIndexOf(" - ");
      if (dashIndex > 0) {
        clientName = pdvRaw.substring(0, dashIndex).trim();
      }

      codCli = `INTV-${finalCnpj}`;
      const inferredCity = bestCityByResearcher.get(pesquisador) || "INTV";

      // Inject into clients array
      if (!clientCnpjMap.has(finalCnpj)) {
        clientCnpjMap.set(finalCnpj, codCli);
        clientsToInsert.push({
          codigo_cliente: codCli,
          rca1: "INTV",
          cnpj: finalCnpj,
          cidade: inferredCity,
          nomecliente: clientName,
          bairro: "INTV",
          razaosocial: clientName,
          fantasia: clientName,
          ramo: "INTV",
          ramo_atividade: "INTV",
          ultimacompra: null,
          bloqueio: "INTV",
        });
      }
    }

    uniqueClientsFound.add(codCli);

    const notaRaw =
      getVal(row, "Nota Média Total Alavancada") ||
      getVal(row, "Nota Media Total Alavancada") ||
      getVal(row, "Nota Média") ||
      getVal(row, "Nota Media");
    const nota =
      typeof notaRaw === "number"
        ? notaRaw
        : parseFloat(String(notaRaw || "0").replace(",", "."));

    if (isNaN(nota)) return;

    const mesAnoRaw = getVal(row, "Mês") || getVal(row, "Mes");
    const parsedMesAno = formatMonthYear(mesAnoRaw);
    const mesAno = parsedMesAno.text;
    const mesNum = parsedMesAno.mes;
    const anoNum = parsedMesAno.ano;

    const semana = getVal(row, "Semana");
    const canal = getVal(row, "Canal");
    const subcanal = getVal(row, "Subcanal");
    const audits = parseInt(getVal(row, "Auditorias Distintas") || 0);

    finalData.push({
      codigo_cliente: codCli,
      mes_ano: mesAno,
      semana: semana,
      pesquisador: pesquisador,
      cnpj_origem: finalCnpj,
      canal: canal,
      subcanal: subcanal,
      nota_media: Number(nota.toFixed(2)),
      auditorias: audits,
      auditorias_perfeitas: 0, // No longer pre-calculated, will be computed in SQL
      mes: mesNum,
      ano: anoNum,
    });
  });

  return { data: finalData, uniqueCount: uniqueClientsFound.size };
}

// Import the headerless PC report by physical column, without emitting other fields.
function readRouteWorksheet(workbook, xlsx) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.['!ref']) throw new Error('Roteirização: a primeira aba está vazia.');
  const range = xlsx.utils.decode_range(sheet['!ref']);
  if (range.e.c < 11 || range.e.r - range.s.r + 1 > 50000) {
    throw new Error('Roteirização: esperado o relatório de 12 colunas, com até 50 mil linhas.');
  }
  const code = value => {
    const s = String(value ?? '').trim();
    if (!/^\d+(?:[.,]0+)?$/.test(s)) return null;
    const n = Number(s.replace(',', '.'));
    return Number.isSafeInteger(n) && n > 0 && n <= 999999999999999 ? String(n) : null;
  };
  const frequencies = new Map([['1','Q1'],['2','Q2'],['3','SEMANAL']]);
  const weekdays = new Set(['SEGUNDA','TERCA','QUARTA','QUINTA','SEXTA','SABADO','DOMINGO']);
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const dateValue = value => {
    let y,m,d;
    if (typeof value === 'number') {
      const parts = xlsx.SSF.parse_date_code(value, { date1904 });
      if (!parts) return null;
      ({y,m,d}=parts);
    } else {
      const s=String(value ?? '').trim();
      const br=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      const iso=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (br) { d=Number(br[1]); m=Number(br[2]); y=Number(br[3]); }
      else if (iso) { y=Number(iso[1]); m=Number(iso[2]); d=Number(iso[3]); }
      else return null;
    }
    const dt = new Date(Date.UTC(y,m-1,d));
    return y>=1900 && y<=9999 && dt.getUTCFullYear()===y && dt.getUTCMonth()===m-1 && dt.getUTCDate()===d
      ? dt.toISOString().slice(0,10) : null;
  };
  const result=[];
  for (let r=range.s.r; r<=range.e.r; r++) {
    const [b,c,d,h,j,l] = [1,2,3,7,9,11].map(col=>sheet[xlsx.utils.encode_cell({r,c:col})]?.v);
    if ([b,c,d,h,j,l].every(v=>v==null || String(v).trim()==='')) continue;
    const seller_code=code(b), client_code=code(c), client_name=String(d ?? '').trim();
    const frequency=frequencies.get(code(h));
    const weekday=String(j ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[-\s]+FEIRA$/,'');
    const next_visit_date=dateValue(l);
    const invalid = !seller_code ? 'B (cód. RCA)' : !client_code ? 'C (cód. cliente)' :
      !client_name || client_name.length>300 ? 'D (nome do cliente)' :
      !frequency ? 'H (frequência 1, 2 ou 3)' : !weekdays.has(weekday) ? 'J (dia da semana)' :
      !next_visit_date ? 'L (data da próxima visita)' : '';
    if (invalid) throw new Error('Roteirização: linha ' + (r+1) + ', coluna ' + invalid + ' inválida.');
    result.push({seller_code,client_code,client_name,frequency,weekday,next_visit_date});
  }
  if (!result.length) throw new Error('Roteirização: nenhuma rota válida encontrada.');
  return result;
}

// The route monitor must use DTPED as transmitted, never the sales-date adjustment.
function readRouteTransmissions(rawRows) {
  const grouped=new Map();
  const code=(v,max=15)=>{
    const text=String(v ?? '').trim();
    if (!/^\d+(?:[.,]0+)?$/.test(text)) return '';
    const n=text.split(/[.,]/)[0].replace(/^0+/,'');
    return n.length<=max ? n : '';
  };
  rawRows.forEach((row,index)=>{
    const seller_code=code(row.CODUSUR),supervisor_code=code(row.CODSUPERVISOR,10);
    const kind=code(row.TIPOVENDA);
    if (!['12','18','21'].includes(supervisor_code) || !seller_code || seller_code==='53' || !['1','9'].includes(kind)) return;
    const order_code=code(row.NUMPED || row.PEDIDO,20),client_code=code(row.CODCLI);
    const parsed=parseDate(row.DTPED);
    const branch=code(row.FILIAL,2).padStart(2,'0');
    if (!order_code || !client_code || !parsed || branch==='00') {
      throw new Error('8095: confira pedido, cliente, filial e DTPED na linha '+(index+2)+'.');
    }
    const order_day=parsed.toISOString().slice(0,10);
    const key=[order_day,order_code,seller_code,client_code,branch].join('|');
    let item=grouped.get(key);
    if (!item) {
      item={order_day,order_code,seller_code,client_code,supervisor_code,branch,
        city:normalizeCityName(row.MUNICIPIO || row.CIDADE || ''),
        client_name:String(row.CLIENTE || row.NOMECLIENTE || row.RAZAOSOCIAL || '').trim(), amount:0};
      grouped.set(key,item);
    }
    item.amount+=parseBrazilianNumber(row.VLVENDA);
  });
  return [...grouped.values()].filter(x=>x.amount>=1).map(({amount,...data})=>data);
}

async function readRouteUpload(file) {
  if (!/\.xlsx?$/i.test(file.name)) throw new Error('Roteirização: selecione um arquivo .xls ou .xlsx.');
  const workbook=XLSX.read(new Uint8Array(await file.arrayBuffer()),{type:'array',cellDates:false});
  return readRouteWorksheet(workbook,XLSX);
}

if (typeof self !== "undefined") {
  self.onmessage = async (event) => {
    // Removed credential requirements since worker no longer interacts with Supabase
    const {
      salesPrevYearFile,
      salesCurrYearFile,
      salesCurrMonthFile,
      clientsFile,
      routeFile,
      productsFile,
      innovationsFile,
      notaInvolvesFile1,
      notaInvolvesFile2,
      cityBranchMap,
      metaEstrelasFile,
      metaEstrelasMes,
      metaEstrelasAno,
      existingClientsMap,
      existingProductsMap,
    } = event.data;

    try {
      if ((salesCurrMonthFile || clientsFile) && !routeFile) {
        throw new Error('Selecione o arquivo obrigatório Roteirização.');
      }
      self.postMessage({
        type: "progress",
        status: "Lendo arquivos...",
        percentage: 5,
      });
      let [
        salesPrevYearDataRaw,
        salesCurrYearHistDataRaw,
        salesCurrMonthDataRaw,
        clientsDataRaw,
        productsDataRaw,
        innovationsDataRaw,
        nota1DataRaw,
        nota2DataRaw,
        metaEstrelasDataRaw,
        routeRows,
      ] = await Promise.all([
        salesPrevYearFile ? readFile(salesPrevYearFile) : Promise.resolve([]),
        salesCurrYearFile ? readFile(salesCurrYearFile) : Promise.resolve([]),
        salesCurrMonthFile ? readFile(salesCurrMonthFile) : Promise.resolve([]),
        clientsFile ? readFile(clientsFile, 'clients') : Promise.resolve([]),
        productsFile ? readFile(productsFile) : Promise.resolve([]),
        innovationsFile ? readFile(innovationsFile) : Promise.resolve([]),
        notaInvolvesFile1 ? readFile(notaInvolvesFile1) : Promise.resolve([]),
        notaInvolvesFile2 ? readFile(notaInvolvesFile2) : Promise.resolve([]),
        metaEstrelasFile ? readFile(metaEstrelasFile) : Promise.resolve([]),
        routeFile ? readRouteUpload(routeFile) : Promise.resolve(null),
      ]);

      self.postMessage({
        type: "progress",
        status: "Filtrando vendas Pepsico e linhas inválidas...",
        percentage: 15,
      });
      const routeOrders = salesCurrMonthFile ? readRouteTransmissions(salesCurrMonthDataRaw || []) : null;
      const pepsicoFilter = (sale) =>
        String(sale["OBSERVACAOFOR"] || "")
          .trim()
          .toUpperCase() === "PEPSICO";
      // Filter out rows where MUNICIPIO is empty/null (Stock pages/Invalid rows)
      const validRowFilter = (sale) => {
        const municipio = sale["MUNICIPIO"];
        return municipio && String(municipio).trim() !== "";
      };

      const combinedFilter = (sale) =>
        pepsicoFilter(sale) && validRowFilter(sale);

      // Save an unfiltered copy specifically for extracting stock for products with 0 sales
      const salesCurrMonthDataUnfiltered = salesCurrMonthDataRaw || [];

      salesPrevYearDataRaw = (salesPrevYearDataRaw || []).filter(
        combinedFilter,
      );
      salesCurrYearHistDataRaw = (salesCurrYearHistDataRaw || []).filter(
        combinedFilter,
      );
      salesCurrMonthDataRaw = (salesCurrMonthDataRaw || []).filter(
        combinedFilter,
      );

      // ⚡ Bolt Optimization: Pre-compute the combined array once using optimized Array.prototype.concat
      // to avoid repeatedly copying 100k+ objects into new memory blocks via [...a, ...b, ...c] spreads down the line.
      const allSalesRaw = salesPrevYearDataRaw.concat(
        salesCurrYearHistDataRaw,
        salesCurrMonthDataRaw,
      );

      // Normalize before city, vendor and supervisor maps are built. These rows
      // are shared with all three import arrays, including historical-only imports.
      allSalesRaw.forEach(normalizeSupervisorIdentity);

      // --- IBGE Code Resolution ---
      self.postMessage({
        type: "progress",
        status: "Verificando códigos IBGE...",
        percentage: 18,
      });

      // Collect all potential codes from sales only (Clients city ignored)
      const potentialCodes = new Set();

      const collectCodes = (row, field) => {
        const val = row[field];
        if (isIbgeCode(val)) potentialCodes.add(String(val).trim());
      };

      allSalesRaw.forEach((r) => collectCodes(r, "MUNICIPIO"));
      // Removed client code collection

      let ibgeMap = {};
      if (potentialCodes.size > 0) {
        self.postMessage({
          type: "progress",
          status: "Buscando nomes de cidades (IBGE)...",
          percentage: 19,
        });
        try {
          ibgeMap = await fetchIbgeMapping();
        } catch (err) {
          console.error("Failed to fetch IBGE mapping:", err);
        }
      }

      const replaceIbgeCode = (row, field) => {
        const val = String(row[field] || "").trim();
        if (isIbgeCode(val) && ibgeMap[val]) {
          row[field] = ibgeMap[val];
        }
      };

      if (Object.keys(ibgeMap).length > 0) {
        salesPrevYearDataRaw.forEach((r) => replaceIbgeCode(r, "MUNICIPIO"));
        salesCurrYearHistDataRaw.forEach((r) =>
          replaceIbgeCode(r, "MUNICIPIO"),
        );
        salesCurrMonthDataRaw.forEach((r) => replaceIbgeCode(r, "MUNICIPIO"));
        // Removed client code replacement
      }

      // --- Create Sales City Map ---
      self.postMessage({
        type: "progress",
        status: "Mapeando cidades pelas vendas...",
        percentage: 19.5,
      });
      const salesCityMap = new Map();

      // Iterate all sales to build map: CODCLI -> MUNICIPIO
      // Use sequential order: PrevYear -> CurrHist -> CurrMonth so latest wins if diff
      allSalesRaw.forEach((row) => {
        const codCli = String(row["CODCLI"] || "").trim();
        const municipio = normalizeCityName(row["MUNICIPIO"]);
        if (codCli && municipio) {
          salesCityMap.set(codCli, municipio);
        }
      });

      // Process Clients
      self.postMessage({
        type: "progress",
        status: "Processando clientes...",
        percentage: 20,
      });
      const clientMap = new Map();
      const clientsToInsert = [];
      // Do not classify registered clients as inactive just because their file was omitted.
      for (const client of existingClientsMap || []) {
        const codCli = String(client.codigo_cliente || "").trim();
        if (!codCli) continue;
        clientMap.set(codCli, {
          nomeCliente: String(client.nomecliente || client.fantasia || "N/A"),
          cidade: salesCityMap.get(codCli) || client.cidade || null,
          bairro: client.bairro || "N/A",
          rca1: String(client.rca1 || "").trim(),
          cnpj: client.cnpj || null,
          razaosocial: String(client.razaosocial || client.nomecliente || "N/A"),
        });
      }

      // ⚡ Bolt Optimization: Parallelize client hashing to avoid sequential await bottleneck.
      const processedClients = await Promise.all(
        (clientsDataRaw || []).map(async (client) => {
          const codCli = String(client["Código"] || "").trim();
          if (!codCli) return null;

          let rca1 = String(client["RCA 1"] || "");
          const nomeClienteStr = String(
            client["Fantasia"] || client["Cliente"] || "N/A",
          ).toUpperCase();
          const razaoSocialStr = String(
            client["Cliente"] || "N/A",
          ).toUpperCase();
          if (
            nomeClienteStr.includes("AMERICANAS S.A") ||
            razaoSocialStr.includes("AMERICANAS S.A")
          ) {
            rca1 = "AMERICANAS";
          }

          const rawCnpj = client["CNPJ/CPF"] || client["Cpf/Cnpj"] || "";
          const cleanedCnpj = rawCnpj
            ? String(rawCnpj).replace(/[^0-9]/g, "")
            : null;
          const ultimaCompraRaw = client["Data da Última Compra"];
          const ultimaCompra = parseDate(ultimaCompraRaw);

          const salesCity = salesCityMap.get(codCli);

          const clientData = {
            codigo_cliente: codCli,
            rca1: rca1,
            cnpj: cleanedCnpj,
            cidade:
              salesCity ||
              String(client["Nome da Cidade"] || client["Cidade"] || "")
                .trim()
                .toUpperCase() ||
              null,
            nomecliente: String(
              client["Fantasia"] || client["Cliente"] || "N/A",
            ),
            bairro: String(client["Bairro"] || "N/A"),
            razaosocial: String(client["Cliente"] || "N/A"),
            fantasia: String(client["Fantasia"] || "N/A"),
            ramo:
              client["Descricao"] &&
              String(client["Descricao"]).trim().toUpperCase() !== "N/A" &&
              String(client["Descricao"]).trim().toUpperCase() !== "N/D"
                ? String(client["Descricao"]).trim().toUpperCase()
                : null,
            ramo_atividade:
              client["Ramo Atividade"] &&
              String(client["Ramo Atividade"]).trim().toUpperCase() !== "N/A" &&
              String(client["Ramo Atividade"]).trim().toUpperCase() !== "N/D"
                ? String(client["Ramo Atividade"]).trim().toUpperCase()
                : null,
            ultimacompra: ultimaCompra ? ultimaCompra.toISOString() : null,
            bloqueio: String(client["Bloqueio"] || "")
              .trim()
              .toUpperCase(),
          };

          const phone = getClientContactField(client, [
            "WHATSAPP", "TELEFONEWHATSAPP", "NUMEROWHATSAPP",
            "CELULAR", "TELEFONECELULAR", "TELEFONECOMERCIAL",
            "TELEFONE", "TEL", "PHONE",
          ]);
          const address = getClientContactField(client, [
            "ENDERECOCOMERCIAL", "ENDERECO", "LOGRADOURO", "RUA",
          ]);
          // Source omissions remain absent; verified contact overrides live separately.
          if (phone.present) clientData.telefone = phone.value;
          if (address.present) clientData.endereco = address.value;

          clientData.row_hash = await generateHash(clientData);

          return {
            codCli,
            rca1,
            cleanedCnpj,
            clientData,
          };
        }),
      );

      for (const res of processedClients) {
        if (!res) continue;
        const { codCli, rca1, cleanedCnpj, clientData } = res;
        clientMap.set(codCli, {
          nomeCliente: clientData.nomecliente,
          cidade: clientData.cidade,
          bairro: clientData.bairro,
          rca1: rca1,
          cnpj: cleanedCnpj,
          razaosocial: clientData.razaosocial,
        });
        clientsToInsert.push(clientData);
      }

      // Pre-compute timestamps for dates to avoid calling parseDate repeatedly
      for (let i = 0; i < allSalesRaw.length; i++) {
        const parsed = parseDate(allSalesRaw[i].DTPED);
        allSalesRaw[i]._dtped_ts = parsed ? parsed.getTime() : 0;
      }

      // --- Unificar Códigos de Produto por Descrição (De-Para) ---
      self.postMessage({
        type: "progress",
        status: "Unificando códigos de produtos...",
        percentage: 25,
      });

      const descToCodeMap = new Map(); // "DESCRICAO" -> { code: "123", time: 123456, dtStr: "" }

      allSalesRaw.forEach((row) => {
        const desc = String(row["DESCRICAO"] || "")
          .trim()
          .toUpperCase();
        const productCode = String(row["PRODUTO"] || "").trim();
        const dtPedRaw = row["DTPED"];

        if (desc && productCode && desc !== "N/D" && desc !== "N/A") {
          const saleTime = row._dtped_ts || 0;

          if (!descToCodeMap.has(desc)) {
            descToCodeMap.set(desc, {
              code: productCode,
              time: saleTime,
              dtStr: String(dtPedRaw),
            });
          } else {
            const current = descToCodeMap.get(desc);
            // Crucial fix: >= to ensure we override if date is the same but we encounter a new code
            // Wait, we only want to override if the code is actually NEWER.
            // If times are exactly equal (e.g. they both sold on the same day and time precision is day only),
            // how do we tie break? Maybe the code itself?
            // Actually, if we just use > it favors the first one it sees.
            // If we use >= it favors the last one it sees.
            if (saleTime > current.time) {
              descToCodeMap.set(desc, {
                code: productCode,
                time: saleTime,
                dtStr: String(dtPedRaw),
              });
            } else if (
              saleTime === current.time &&
              productCode !== current.code
            ) {
              // Tie-break for identical dates: favor the higher product code numerically (assuming newer codes are higher)
              const p1 = parseInt(productCode, 10);
              const p2 = parseInt(current.code, 10);
              if (!isNaN(p1) && !isNaN(p2) && p1 > p2) {
                descToCodeMap.set(desc, {
                  code: productCode,
                  time: saleTime,
                  dtStr: String(dtPedRaw),
                });
              }
            }
          }
        }
      });

      // Apply Unification (Objects in allSalesRaw are references to the ones in salesPrevYearDataRaw etc.)
      allSalesRaw.forEach((row) => {
        const desc = String(row["DESCRICAO"] || "")
          .trim()
          .toUpperCase();
        if (desc && descToCodeMap.has(desc)) {
          row["PRODUTO"] = descToCodeMap.get(desc).code;
        }
      });

      self.postMessage({
        type: "progress",
        status: "Mapeando produtos...",
        percentage: 30,
      });
      const productMasterMap = new Map();
      const dimProducts = new Map();
      for (const product of existingProductsMap || []) {
        const master = Number(product.qtde_embalagem_master);
        if (Number.isFinite(master) && master > 0) {
          productMasterMap.set(String(product.codigo).trim(), master);
        }
      }
      const allowedSuppliers = new Set(["707", "708", "752", "1119"]);

      const activeProductCodes = new Set();
      const collectProductCodes = (row) => {
        const productCode = String(row["PRODUTO"] || "").trim();
        if (productCode) activeProductCodes.add(productCode);
      };
      salesPrevYearDataRaw.forEach(collectProductCodes);
      salesCurrYearHistDataRaw.forEach(collectProductCodes);
      salesCurrMonthDataRaw.forEach(collectProductCodes);

      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      productsDataRaw.forEach((prod) => {
        const productCode = String(prod["Código"] || "").trim();
        if (!productCode) return;

        const dtCadastroRaw = prod["Dt.Cadastro"];
        const dtCadastro = parseDate(dtCadastroRaw);

        let isRecent = false;
        if (dtCadastro) {
          isRecent = dtCadastro >= thirtyDaysAgo;
        }

        if (!activeProductCodes.has(productCode) && !isRecent) return;

        const codFor = String(prod["Fornecedor"] || "").trim();

        // Filter: Only process allowed suppliers (Pepsico)
        if (!allowedSuppliers.has(codFor)) return;

        const rawMaster = prod["Qtde embalagem master(Compra)"];
        const qtdeMaster = parseBrazilianNumber(rawMaster);
        if (rawMaster === undefined || rawMaster === null ||
            !/^\d+(?:[.,]\d+)*$/.test(String(rawMaster).trim()) ||
            !Number.isInteger(qtdeMaster) || qtdeMaster <= 0) {
          throw new Error(`Produto ${productCode}: quantidade da embalagem master ausente ou inválida. Corrija a planilha de produtos antes de importar.`);
        }
        productMasterMap.set(productCode, qtdeMaster);

        const desc = String(prod["Descrição"] || "").trim();
        dimProducts.set(productCode, {
          descricao: desc,
          codfor: codFor,
          qtde_embalagem_master: qtdeMaster,
          dt_cadastro: dtCadastro
            ? dtCadastro.toISOString().split("T")[0]
            : null,
        });
      });

      // --- Logic for Inactive Clients (City -> Filial -> Supervisor) ---
      // 1. Identify New Cities and Use Provided Branch Map
      const newCitiesSet = new Set();
      const existingCityMap = cityBranchMap || {}; // Format: { "CITY NAME": "FILIAL" }

      // Helper to check and collect new cities
      const checkCity = (row) => {
        const cidade = normalizeCityName(row["MUNICIPIO"]);
        if (cidade && !existingCityMap.hasOwnProperty(cidade)) {
          newCitiesSet.add(cidade);
        }
      };

      allSalesRaw.forEach(checkCity);

      // 2. Identify Predominant Supervisor for City (using Curr Month only) for Inactive Logic
      const citySupervisorCounts = new Map(); // City -> Map(Supervisor -> Count)

      salesCurrMonthDataRaw.forEach((row) => {
        // Only consider sales from Active Clients (present in clientMap)
        const codCli = String(row["CODCLI"] || "").trim();
        if (!clientMap.has(codCli)) return;

        const cidade = normalizeCityName(row["MUNICIPIO"]);
        let supervisor = String(row["SUPERV"] || "").trim();

        if (!cidade || !supervisor) return;
        if (supervisor.toUpperCase().includes("INATIVOS") || supervisor.toUpperCase().includes("DESCONHECIDO")) return;

        if (supervisor.trim().toUpperCase() === "OSÉAS SANTOS OL")
          supervisor = "OSVALDO NUNES O";
        const supervisorUpper = supervisor.toUpperCase();
        if (supervisorUpper === "BALCAO" || supervisorUpper === "BALCÃO")
          return;

        if (!citySupervisorCounts.has(cidade)) {
          citySupervisorCounts.set(cidade, new Map());
        }
        const counts = citySupervisorCounts.get(cidade);
        counts.set(supervisor, (counts.get(supervisor) || 0) + 1);
      });

      const cityPredominantSupervisorMap = new Map();
      citySupervisorCounts.forEach((counts, cidade) => {
        let maxCount = 0;
        let winner = "N/A";
        counts.forEach((count, superv) => {
          if (count > maxCount) {
            maxCount = count;
            winner = superv;
          }
        });
        cityPredominantSupervisorMap.set(cidade, winner);
      });

      // Combine Sales for Map Logic (Already computed as allSalesRaw using .concat earlier)
      self.postMessage({
        type: "progress",
        status: "Criando mapa mestre de vendedores...",
        percentage: 40,
      });
      // Cadastro supplies identity when the RCA has no sales in this upload.
      const clientRcaNames = new Map();
      (clientsDataRaw || []).forEach((client) => {
        const code = String(client["RCA 1"] || "").trim();
        const name = String(client["Nome RCA"] || "").trim();
        if (code && name && !/^(DESCONHECIDO|N\/A)$/i.test(name)) {
          clientRcaNames.set(code, name);
        }
      });
      const rcaInfoMap = new Map();
      const supervisorCodeMap = new Map(); // CODSUPERVISOR -> SUPERV NAME
      const supervisorNameMap = new Map(); // SUPERV NAME -> CODSUPERVISOR
      const clientLastVendorMap = new Map(); // CODCLI -> CODUSUR
      const vendorCitiesMap = new Map(); // CODUSUR -> Set(MUNICIPIO)

      // Sort all sales by date for RCA owner determination
      allSalesRaw.sort((a, b) => {
        return a._dtped_ts - b._dtped_ts;
      });

      for (const row of allSalesRaw) {
        const codusur = String(row["CODUSUR"] || "").trim();
        const codcli = String(row["CODCLI"] || "").trim();
        const municipio = normalizeCityName(row["MUNICIPIO"]);

        if (!codusur) continue;
        let supervisor = String(row["SUPERV"] || "").trim();
        let codSupervisor = String(row["CODSUPERVISOR"] || "").trim();
        const nome = String(row["NOME"] || "").trim();

        if (supervisor.trim().toUpperCase() === "OSÉAS SANTOS OL")
          supervisor = "OSVALDO NUNES O";
        const supervisorUpper = (supervisor || "").trim().toUpperCase();
        if (supervisorUpper === "BALCAO" || supervisorUpper === "BALCÃO")
          supervisor = "BALCAO";

        const isInvalidSupervisor = supervisorUpper.includes("INATIVOS") || supervisorUpper.includes("DESCONHECIDO");

        if (codSupervisor && supervisor) {
          const currentValidName = supervisorCodeMap.get(codSupervisor);
          if (!currentValidName || !isInvalidSupervisor) {
            supervisorCodeMap.set(codSupervisor, supervisor);
            supervisorNameMap.set(supervisor, codSupervisor);
          }
        }

        const existingEntry = rcaInfoMap.get(codusur);
        if (!existingEntry) {
          rcaInfoMap.set(codusur, {
            NOME: nome || "N/A",
            SUPERV: supervisor || "N/A",
            CODSUPERVISOR: codSupervisor || "N/A",
          });
        } else {
          if (nome) existingEntry.NOME = nome;
          // Protect supervisor overwrite in RCA Info Map
          if (supervisor) {
             const currentSuperv = existingEntry.SUPERV || "";
             const isCurrentInvalid = currentSuperv.toUpperCase().includes("INATIVOS") || currentSuperv.toUpperCase().includes("DESCONHECIDO");

             // Only overwrite if the current is invalid, or the new one is valid
             // Since sales are sorted by date, latest valid record wins.
             if (isCurrentInvalid || !isInvalidSupervisor) {
                 existingEntry.SUPERV = supervisor;
             }
          }
          // Keep supervisor name/code together when the latest row is a placeholder.
          if (codSupervisor && (isInvalidSupervisor === false ||
              !existingEntry.SUPERV || existingEntry.SUPERV === "N/A" ||
              /INATIVOS|DESCONHECIDO/.test(existingEntry.SUPERV.toUpperCase()))) {
            existingEntry.CODSUPERVISOR = codSupervisor;
          }
        }

        // Build Client Last Vendor Map (sales sorted by date, so last one overwrites)
        if (codcli && codusur) {
          clientLastVendorMap.set(codcli, codusur);
        }

        // Build Vendor Cities Map
        if (codusur && municipio) {
          if (!vendorCitiesMap.has(codusur)) {
            vendorCitiesMap.set(codusur, new Set());
          }
          vendorCitiesMap.get(codusur).add(municipio);
        }
      }

      self.postMessage({
        type: "progress",
        status: "Processando e Reatribuindo vendas...",
        percentage: 50,
      });

      const reattributeSales = (salesData, isCurrMonth = false) => {
        const balcaoSpecialClients = new Set([
          "6421",
          "7706",
          "9814",
          "11405",
          "9763",
          "6769",
          "11625",
          "12321",
          "12034",
          "12125",
          "11625",
          "12070",
          "12072",
          "12071",
          "12142",
          "12143",
          "9757",
          "12285",
          "480",
          "12360",
          "12151",
        ]);
        return salesData.map((sale) => {
          const originalCodCli = String(sale["CODCLI"] || "").trim();
          const originalCodUsur = String(sale["CODUSUR"] || "").trim();
          const newSale = { ...sale };

          // 1. Strict Branch Force Logic (No exceptions)
          const municipio = normalizeCityName(newSale["MUNICIPIO"]);
          const configuredFilial = existingCityMap[municipio];
          if (configuredFilial) {
            newSale["FILIAL"] = configuredFilial;
          }
          const finalFilial = String(newSale["FILIAL"] || "00").trim();

          // 2. Identify Client Status (Active vs Inactive)
          const clientData = clientMap.get(originalCodCli);
          const rca1 = clientData ? String(clientData.rca1 || "").trim() : null;
          const isRca53 = rca1 === "53";
          const isInactive = !clientData || !rca1 || isRca53 || rca1.startsWith('INAT_');

          // Check for Special Cases

          // Case A: 9569/53 Exception
          const isBalcaoException =
            originalCodCli === "9569" && originalCodUsur === "53";
          // Case B: Balcao List
          const isBalcaoList = balcaoSpecialClients.has(originalCodCli);

          // Case C: Americanas
          const rawName = String(
            newSale["CLIENTE"] ||
              newSale["NOMECLIENTE"] ||
              newSale["RAZAOSOCIAL"] ||
              "",
          ).toUpperCase();
          const clientName = clientData
            ? clientData.nomeCliente.toUpperCase()
            : rawName;
          const clientRazao = clientData
            ? clientData.razaosocial.toUpperCase()
            : "";
          const isAmericanas =
            clientName.includes("AMERICANAS") ||
            clientName.includes("AMERICANAS S.A") ||
            clientRazao.includes("AMERICANAS") ||
            clientRazao.includes("AMERICANAS S.A");

          if (isBalcaoException) {
            newSale["CODUSUR"] = "BALCAO_SP";
            newSale["NOME"] = "BALCAO";
            newSale["SUPERV"] = "BALCAO";
            newSale["CODCLI"] = "7706";
          } else if (isBalcaoList) {
            newSale["CODUSUR"] = "BALCAO_SP";
            newSale["NOME"] = "BALCAO";
            newSale["SUPERV"] = "BALCAO";
            newSale["CODSUPERVISOR"] = "8";
          } else if (isAmericanas) {
            newSale["CODUSUR"] = "AMERICANAS";
            newSale["NOME"] = "AMERICANAS";
            newSale["SUPERV"] = "SV AMERICANAS";
            newSale["CODSUPERVISOR"] = "SV_AMERICANAS";
            // Branch is already set by Strict Logic above
          } else if (isInactive) {
            // 3. Inactive Logic:
            // New Rule:
            // 1. Identify last vendor for this client
            // 2. Identify all cities that vendor served
            // 3. Identify predominant supervisor currently across those cities (aggregate count)
            // 4. Assign to that supervisor and "INATIVOS [SUPERVISOR]" vendor.

            let targetSupervisor = null;
            const lastVendor = clientLastVendorMap.get(originalCodCli);

            if (lastVendor) {
              const vendorCities = vendorCitiesMap.get(lastVendor);
              if (vendorCities && vendorCities.size > 0) {
                const supervisorAggregatedCounts = new Map();

                vendorCities.forEach((city) => {
                  const cityCounts = citySupervisorCounts.get(city);
                  if (cityCounts) {
                    cityCounts.forEach((count, superv) => {
                      supervisorAggregatedCounts.set(
                        superv,
                        (supervisorAggregatedCounts.get(superv) || 0) + count,
                      );
                    });
                  }
                });

                let maxCount = 0;
                supervisorAggregatedCounts.forEach((count, superv) => {
                  if (count > maxCount) {
                    maxCount = count;
                    targetSupervisor = superv;
                  }
                });
              }
            }

            // Fallback if no last vendor or no active supervisor found (use current city predominance)
            if (!targetSupervisor) {
              targetSupervisor =
                cityPredominantSupervisorMap.get(municipio) || "INATIVOS";
            }

            const sanitizedSupervisor = targetSupervisor.replace(
              /[^A-Z0-9]/g,
              "",
            ); // Simple sanitization for code

            newSale["SUPERV"] = targetSupervisor;
            newSale["CODUSUR"] = `INAT_${sanitizedSupervisor}`;
            newSale["NOME"] = `INATIVOS ${targetSupervisor}`;

            const targetSupervisorCode =
              supervisorNameMap.get(targetSupervisor);
            if (targetSupervisorCode) {
              newSale["CODSUPERVISOR"] = targetSupervisorCode;
            } else {
              newSale["CODSUPERVISOR"] = "SEM_SUPERVISOR";
              newSale["SUPERV"] = "SEM SUPERVISOR ATUAL";
            }
          } else {
            // 4. Active Logic: Supervisor by Vendor's Latest Status
            // User Rule: "todos os clientes que não são identificados como INATIVOS... identificar o supervisor desse vendedor será o qual ele vendeu por ultimo"

            // Use Client's RCA1 as the source of truth for "Who is the vendor?"
            // Fallback to original sale CODUSUR if RCA1 is missing (though active clients should have RCA1)
            const targetVendorCode =
              rca1 || String(newSale["CODUSUR"] || "").trim();

            if (targetVendorCode && rcaInfoMap.has(targetVendorCode)) {
              const vendorInfo = rcaInfoMap.get(targetVendorCode);
              newSale["CODUSUR"] = targetVendorCode;
              newSale["NOME"] = vendorInfo.NOME;

              // New Rule: Vendor 190 -> Supervisor 12
              if (targetVendorCode === "190") {
                newSale["CODSUPERVISOR"] = "12";
                newSale["SUPERV"] =
                  supervisorCodeMap.get("12") || "SUPERVISOR 12";
              } else {
                newSale["SUPERV"] = vendorInfo.SUPERV;
                if (
                  vendorInfo.CODSUPERVISOR &&
                  vendorInfo.CODSUPERVISOR !== "N/A"
                ) {
                  newSale["CODSUPERVISOR"] = vendorInfo.CODSUPERVISOR;
                } else {
                  newSale["CODSUPERVISOR"] = "SEM_SUPERVISOR";
                  newSale["SUPERV"] = "SEM SUPERVISOR ATUAL";
                }
              }
            } else {
              // Fallback if vendor unknown in map (rare)
              if (!rca1) {
                // Use original sale info if RCA1 is missing
              } else {
                newSale["CODUSUR"] = rca1;
                newSale["NOME"] = clientRcaNames.get(rca1) || "Desconhecido";
                newSale["SUPERV"] = "SEM SUPERVISOR ATUAL";
                newSale["CODSUPERVISOR"] = "SEM_SUPERVISOR";
              }
            }
          }

          return newSale;
        });
      };

      const reattributedPrevYear = reattributeSales(
        salesPrevYearDataRaw,
        false,
      );
      const reattributedCurrYearHist = reattributeSales(
        salesCurrYearHistDataRaw,
        false,
      );
      const reattributedCurrMonth = reattributeSales(
        salesCurrMonthDataRaw,
        true,
      );

      const processedPrevYear = processSalesData(
        reattributedPrevYear,
        clientMap,
        productMasterMap,
      );
      const processedCurrYearHist = processSalesData(
        reattributedCurrYearHist,
        clientMap,
        productMasterMap,
      );
      const processedCurrMonth = processSalesData(
        reattributedCurrMonth,
        clientMap,
        productMasterMap,
      );

      // --- Collect Stock from Current Month ---
      self.postMessage({
        type: "progress",
        status: "Extraindo estoque...",
        percentage: 75,
      });
      const productStockMap = new Map(); // "codigo-filial" -> { codigo, filial, estoque }
      salesCurrMonthDataUnfiltered.forEach((row) => {
        const productCode = String(row["PRODUTO"] || "").trim();
        if (!productCode) return;

        let filialValue = String(row["FILIAL"] || "").trim();
        if (filialValue === "5") filialValue = "05";
        if (filialValue === "8") filialValue = "08";
        if (!filialValue) return;

        let stockStr = row["ESTOQUECX"];
        // If ESTOQUECX is missing or zero, fallback to ESTOQUEUNIT to try to capture stock
        if (!stockStr || stockStr === "0" || stockStr === 0) {
          if (row["ESTOQUEUNIT"] !== undefined && row["ESTOQUEUNIT"] !== null && row["ESTOQUEUNIT"] !== "") {
            // Convert unit stock with the imported or already registered packaging.
            const qtdeMaster = productMasterMap.get(productCode);
            const unitVal = parseBrazilianNumber(row["ESTOQUEUNIT"]);
            if (!qtdeMaster && unitVal !== 0) {
              throw new Error(`Produto ${productCode}: não é possível converter estoque em unidades sem uma embalagem master válida. Importe o cadastro de produtos.`);
            }
            stockStr = unitVal === 0 ? 0 : unitVal / qtdeMaster;
          }
        }
        
        if (stockStr !== undefined && stockStr !== null && stockStr !== "") {
          let stockVal = parseBrazilianNumber(stockStr);
          stockVal = Math.round(stockVal * 1000) / 1000;

          const key = `${productCode}-${filialValue}`;
          const currentEntry = productStockMap.get(key);
          if (!currentEntry) {
            productStockMap.set(key, {
              codigo: productCode,
              filial: filialValue,
              estoque: stockVal,
            });
          } else {
            // Keep the maximum stock found for this product/filial combination to prevent 0-overwrites
            if (stockVal > currentEntry.estoque) {
              currentEntry.estoque = stockVal;
            }
          }
        }
      });
      const finalProductStock = salesCurrMonthFile
        ? Array.from(productStockMap.values())
        : null;

      // --- Collect Dimensions (Supervisors, Vendors, Providers) ---
      self.postMessage({
        type: "progress",
        status: "Extraindo dimensões (Supervisores, Vendedores)...",
        percentage: 80,
      });

      const dimSupervisors = new Map();
      const dimVendors = new Map(clientRcaNames);
      const dimProviders = new Map();
      // dimProducts initialized earlier

      const collectDimensions = (salesArray) => {
        salesArray.forEach((sale) => {
          if (sale.codsupervisor && sale.superv) {
            const codSup = String(sale.codsupervisor).trim();
            if (codSup === "8") {
              dimSupervisors.set(codSup, "BALCAO");
            } else {
              const currentName = dimSupervisors.get(codSup);
              const newName = String(sale.superv).trim();
              const isInvalid = newName.toUpperCase().includes("INATIVOS") || newName.toUpperCase().includes("DESCONHECIDO");

              const isCurrentInvalid = currentName && (currentName.toUpperCase().includes("INATIVOS") || currentName.toUpperCase().includes("DESCONHECIDO"));

              if (!currentName || isCurrentInvalid || !isInvalid) {
                dimSupervisors.set(codSup, newName);
              }
            }
          }
          if (sale.codusur && sale.nome)
            dimVendors.set(sale.codusur, sale.nome);
          if (sale.codfor && sale.fornecedor)
            dimProviders.set(sale.codfor, sale.fornecedor);
          // Sales do not contain packaging metadata. Never fabricate a product with master=1.
        });
      };

      collectDimensions(processedPrevYear);
      collectDimensions(processedCurrYearHist);
      collectDimensions(processedCurrMonth);

      // --- Final Processing (Bonification Only, No Hashing for Sales - Using Chunking) ---

      // Chunk Helper
      const chunkData = async (salesArray, isHistory = false) => {
        const chunks = {}; // Key: 'YYYY-MM', Value: { rows: [], hash: '' }

        // Process rows
        for (const sale of salesArray) {
          let newSale = { ...sale };

          // 1. Bonification Logic
          const tipo = newSale.tipovenda;
          if ((tipo === "5" || tipo === "11") && newSale.vlvenda > 0) {
            newSale.vlbonific = (newSale.vlbonific || 0) + newSale.vlvenda;
            newSale.vlvenda = 0;
          }

          // 2. Data Optimization
          delete newSale.cliente_nome;
          delete newSale.bairro;
          delete newSale.descricao;
          delete newSale.observacaofor;

          // 3. Normalization (Remove Text Columns, keep Codes)
          delete newSale.superv;
          delete newSale.nome; // Vendedor Name
          delete newSale.fornecedor;

          // 2b. History-specific Optimization
          if (isHistory) {
            // delete newSale.pedido; // PRESERVED FOR FREQUENCY TABLE
            // delete newSale.posicao; // REMOVED
          }

          // Identify Chunk Key (YYYY-MM)
          let dateStr = newSale.dtped; // ISO String
          if (!dateStr && newSale.dtped instanceof Date)
            dateStr = newSale.dtped.toISOString();

          let chunkKey = "INVALID";
          if (dateStr && dateStr.length >= 7) {
            chunkKey = dateStr.substring(0, 7); // 'YYYY-MM'
          }

          if (!chunks[chunkKey]) chunks[chunkKey] = { rows: [] };
          chunks[chunkKey].rows.push(newSale);
        }

        // Hash Chunks
        const chunkKeys = Object.keys(chunks);

        // ⚡ Bolt Optimization: Parallelize chunk hashing to avoid sequential await bottleneck.
        await Promise.all(
          chunkKeys.map(async (key) => {
            // Sort rows to ensure deterministic hash (by order ID or composite key if possible, else rely on input order stability + sort)
            // Sorting by 'pedido', then 'produto', then 'vlvenda' for determinism
            // ⚡ Bolt Optimization: Avoid O(N log N) string concatenation by doing sequential property comparison
            chunks[key].rows.sort((a, b) => {
              const pa = a.pedido || "";
              const pb = b.pedido || "";
              if (pa !== pb) return pa < pb ? -1 : 1;

              const pra = a.produto || "";
              const prb = b.produto || "";
              if (pra !== prb) return pra < prb ? -1 : 1;

              const va = a.vlvenda || 0;
              const vb = b.vlvenda || 0;
              return va < vb ? -1 : va > vb ? 1 : 0;
            });

            // Calculate Chunk Hash (SHA-256 of JSON string of sorted rows)
            const jsonStr = JSON.stringify(chunks[key].rows);
            const data = _hashEncoder.encode(jsonStr);
            const hashBuffer = await self.crypto.subtle.digest("SHA-256", data);
            const hashArray = new Uint8Array(hashBuffer);

            let hex = "";
            for (let i = 0; i < hashArray.length; i++) {
              hex += _hexMap[hashArray[i]];
            }
            chunks[key].hash = hex;
          }),
        );

        return chunks;
      };

      const historyChunks =
        salesPrevYearFile || salesCurrYearFile
          ? await chunkData(
              [...processedPrevYear, ...processedCurrYearHist],
              true,
            )
          : null;
      const detailedChunks = salesCurrMonthFile
        ? await chunkData(processedCurrMonth, false)
        : null;

      self.postMessage({
        type: "progress",
        status: "Preparando dados para envio...",
        percentage: 90,
      });

      // Helper to convert Map to Array of Objects
      const mapToObjArray = (map) =>
        Array.from(map.entries()).map(([codigo, nome]) => ({ codigo, nome }));

      // If history files were omitted, do not send historyChunks to prevent sync/wiping behavior
      const finalHistoryChunks = historyChunks;

      // Only return newProducts if productsFile was provided to avoid overwriting table with partial data from sales
      const finalProducts = productsFile
        ? Array.from(dimProducts.entries()).map(([codigo, val]) => ({
            codigo,
            descricao: val.descricao,
            codfor: val.codfor,
            qtde_embalagem_master: val.qtde_embalagem_master,
            dt_cadastro: val.dt_cadastro,
          }))
        : null;

      // Process Innovations
      let finalInnovations = null;
      if (innovationsDataRaw && innovationsDataRaw.length > 0) {
        finalInnovations = innovationsDataRaw
          .map((item) => ({
            codigo: String(item["Codigo"] || item["codigo"] || "").trim(),
            inovacoes: String(
              item["Inovacoes"] || item["inovacoes"] || "",
            ).trim(),
          }))
          .filter((item) => item.codigo);
      }

      // Process Nota Perfeita
      let finalNotaPerfeita = null;
      if (
        (nota1DataRaw && nota1DataRaw.length > 0) ||
        (nota2DataRaw && nota2DataRaw.length > 0)
      ) {
        // Create clientCNPJMap for Loja Perfeita helper
        const clientCnpjMap = new Map();
        if (existingClientsMap && existingClientsMap.length > 0) {
          for (const client of existingClientsMap) {
            const codCli = String(client.codigo_cliente || "").trim();
            const cnpjRaw = client.cnpj || client.cnpj_cpf;
            if (codCli && cnpjRaw) {
              let cnpjStr = String(cnpjRaw);
              if (typeof cnpjRaw === "number" && cnpjStr.includes("e")) {
                try {
                  cnpjStr = cnpjRaw.toLocaleString("fullwide", {
                    useGrouping: false,
                  });
                } catch (e) {}
              }
              cnpjStr = cnpjStr.replace(/[^0-9]/g, "");
              if (cnpjStr) clientCnpjMap.set(cnpjStr, codCli);
            }
          }
        }
        if (clientsDataRaw && clientsDataRaw.length > 0) {
          for (const client of clientsDataRaw) {
            const codCli = String(
              client["Código"] || client["Codigo"] || client["codigo"] || "",
            ).trim();
            const getClientVal = (row, keyPart) => {
              const keyUpper = keyPart.toUpperCase();
              for (const k in row) {
                if (k.toUpperCase().includes(keyUpper)) return row[k];
              }
              return undefined;
            };
            const cnpjRaw =
              getClientVal(client, "CNPJ") || getClientVal(client, "CPF");
            if (codCli && cnpjRaw) {
              let cnpjStr = String(cnpjRaw);
              if (typeof cnpjRaw === "number" && cnpjStr.includes("e")) {
                try {
                  cnpjStr = cnpjRaw.toLocaleString("fullwide", {
                    useGrouping: false,
                  });
                } catch (e) {}
              }
              cnpjStr = cnpjStr.replace(/[^0-9]/g, "");
              if (cnpjStr) clientCnpjMap.set(cnpjStr, codCli);
            }
          }
        }
        const notaResult = processLojaPerfeita(
          [nota1DataRaw, nota2DataRaw],
          clientCnpjMap,
          clientsToInsert,
        );
        finalNotaPerfeita = notaResult.data;
      }

      // Collect all data to return

      // Process Metas Estrelas
      let finalMetaEstrelas = null;
      if (metaEstrelasFile) {
        self.postMessage({
          type: "progress",
          status: "Processando Metas Estrelas...",
          percentage: 95,
        });
        finalMetaEstrelas = processMetasEstrelas(
          metaEstrelasDataRaw,
          metaEstrelasMes,
          metaEstrelasAno,
        );
      }

      const resultPayload = {
        routeRows,
        routeOrders,
        historyChunks: finalHistoryChunks,
        detailedChunks: detailedChunks,
        clients: clientsFile ? clientsToInsert : null,
        newCities: Array.from(newCitiesSet),
        newSupervisors:
          salesPrevYearFile || salesCurrYearFile || salesCurrMonthFile
            ? mapToObjArray(dimSupervisors)
            : null,
        newVendors:
          clientsFile || salesPrevYearFile || salesCurrYearFile || salesCurrMonthFile
            ? mapToObjArray(dimVendors)
            : null,
        newProviders:
          salesPrevYearFile || salesCurrYearFile || salesCurrMonthFile
            ? mapToObjArray(dimProviders)
            : null,
        newProducts: finalProducts,
        productStock: finalProductStock,
        innovations: finalInnovations,
        notaPerfeita: finalNotaPerfeita,
        metaEstrelas: finalMetaEstrelas,
      };

      self.postMessage({ type: "result", data: resultPayload });
    } catch (error) {
      self.postMessage({
        type: "error",
        message: error.message + (error.stack ? `\nStack: ${error.stack}` : ""),
      });
    }
  };
}

// Export functions for testing in Node.js environment
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseDate,
    parseExcelDate,
    parseBrazilianNumber,
    isIbgeCode,
    generateHash,
    normalizeCityName,
    processMetasEstrelas,
  };
}



