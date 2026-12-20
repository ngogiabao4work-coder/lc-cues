// Local test copy from LC Radar. Rebuild with npm run bundle:lab.
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// showroom/validation.js
var require_validation = __commonJS({
  "showroom/validation.js"(exports2, module2) {
    "use strict";
    var sharp = require("sharp");
    var kinds = ["hunt", "trade", "consign", "visit", "hold", "alert", "inquiry"];
    var transitions = {
      new: ["reviewing", "confirmed", "completed", "cancelled"],
      reviewing: ["confirmed", "completed", "cancelled"],
      confirmed: ["shipping", "completed", "cancelled"],
      shipping: ["completed", "cancelled"],
      completed: [],
      cancelled: [],
      expired: []
    };
    var HttpError = class extends Error {
      constructor(status, message) {
        super(message);
        this.status = status;
      }
    };
    function field(value, maxLength, label, minLength = 0) {
      if (value == null) value = "";
      if (typeof value !== "string" || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
        throw new HttpError(400, label + " kh\xF4ng h\u1EE3p l\u1EC7.");
      }
      const text = value.trim().normalize("NFC");
      if (text.length < minLength || text.length > maxLength) {
        throw new HttpError(400, "Ki\u1EC3m tra l\u1EA1i " + label.toLowerCase() + " (t\u1ED1i \u0111a " + maxLength + " k\xFD t\u1EF1).");
      }
      return text;
    }
    function money(value) {
      if (value == null || value === "") return null;
      if (!Number.isSafeInteger(value) || value < 0 || value > 1e12) {
        throw new HttpError(400, "H\xE3y nh\u1EADp s\u1ED1 ti\u1EC1n b\u1EB1ng \u0111\u1ED3ng Vi\u1EC7t Nam.");
      }
      return value || null;
    }
    function alertTargets(input) {
      const invalid = new HttpError(400, "Ki\u1EC3m tra l\u1EA1i danh s\xE1ch c\xE2y c\u1EA7n theo d\xF5i.");
      if (!Array.isArray(input) || !input.length || input.length > 500) throw invalid;
      const seen = /* @__PURE__ */ new Set();
      return input.map((item) => {
        const { code, unitKey, displayPrice } = item || {};
        if (typeof code !== "string" || !/^K?\d{1,9}$/.test(code) || seen.has(code)) throw invalid;
        if (unitKey !== null && (typeof unitKey !== "string" || !/^[a-f0-9]{32}$/.test(unitKey))) throw invalid;
        if (displayPrice !== null && (!Number.isSafeInteger(displayPrice) || displayPrice <= 0)) throw invalid;
        seen.add(code);
        return { code, unitKey, displayPrice: money(displayPrice) };
      });
    }
    function appointmentTime(value) {
      const invalid = new HttpError(400, "H\xE3y ch\u1ECDn ng\xE0y v\xE0 gi\u1EDD h\u1EB9n h\u1EE3p l\u1EC7.");
      if (typeof value !== "string") throw invalid;
      const parts = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/.exec(value);
      if (!parts) throw invalid;
      const date = new Date(parts[1]);
      if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== parts[1]) throw invalid;
      const when = new Date(parts[2] ? value : value + "+07:00");
      if (!Number.isFinite(+when)) throw invalid;
      return when.toISOString();
    }
    function requestFields(body) {
      if (body.consent !== true) throw new HttpError(400, "H\xE3y \u0111\u1ED3ng \xFD cho LC Cues li\xEAn h\u1EC7 v\u1EC1 y\xEAu c\u1EA7u n\xE0y.");
      if (!kinds.includes(body.kind)) throw new HttpError(400, "Lo\u1EA1i y\xEAu c\u1EA7u kh\xF4ng h\u1EE3p l\u1EC7.");
      if (typeof body.requestId !== "string" || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(body.requestId)) {
        throw new HttpError(400, "M\xE3 g\u1EEDi kh\xF4ng h\u1EE3p l\u1EC7. H\xE3y t\u1EA3i l\u1EA1i trang.");
      }
      const code = field(body.code, 10, "M\xE3 s\u1EA3n ph\u1EA9m").toUpperCase();
      if ((code || body.kind === "hold") && !/^K?\d{1,9}$/.test(code)) {
        throw new HttpError(400, "Ki\u1EC3m tra l\u1EA1i m\xE3 s\u1EA3n ph\u1EA9m.");
      }
      const photos = body.photos ?? [];
      if (!Array.isArray(photos) || photos.length > 4) {
        throw new HttpError(400, "Ch\u1ECDn t\u1ED1i \u0111a 4 \u1EA3nh.");
      }
      const appointment = body.appointment || body.kind === "visit" ? appointmentTime(body.appointment) : "";
      const expected = {};
      if (body.kind === "alert" && body.expectedTargets !== void 0) {
        expected.expectedTargets = alertTargets(body.expectedTargets);
      }
      if (body.kind === "hold") {
        if (body.expectedUnit !== void 0) {
          if (typeof body.expectedUnit !== "string" || !/^[a-f0-9]{32}$/.test(body.expectedUnit)) {
            throw new HttpError(400, "M\xE3 nh\u1EADn di\u1EC7n c\xE2y kh\xF4ng h\u1EE3p l\u1EC7.");
          }
          expected.expectedUnit = body.expectedUnit;
        }
        if (body.expectedPrice !== void 0) {
          if (body.expectedPrice !== null && !Number.isSafeInteger(body.expectedPrice)) {
            throw new HttpError(400, "Gi\xE1 \u0111ang xem kh\xF4ng h\u1EE3p l\u1EC7.");
          }
          expected.expectedPrice = money(body.expectedPrice);
        }
      }
      return {
        kind: body.kind,
        code,
        name: field(body.name, 100, "T\xEAn"),
        contact: field(body.contact, 150, "Th\xF4ng tin li\xEAn h\u1EC7", 3),
        message: field(body.message, 2e3, "N\u1ED9i dung"),
        budget: money(body.budget),
        asking: money(body.asking),
        appointment,
        photoCount: photos.length,
        ...expected
      };
    }
    async function preparePhotos(photos) {
      const result = [];
      const prefix = "data:image/jpeg;base64,";
      const invalid = new HttpError(400, "Ch\u1ECDn \u1EA3nh JPEG h\u1EE3p l\u1EC7, t\u1ED1i \u0111a 1 MB v\xE0 16 megapixel m\u1ED7i \u1EA3nh.");
      for (const photo of photos) {
        if (typeof photo !== "string" || !photo.startsWith(prefix)) throw invalid;
        const encoded = photo.slice(prefix.length);
        const bytes = Buffer.from(encoded, "base64");
        if (bytes.length > 1024 * 1024 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 || bytes.toString("base64") !== encoded) throw invalid;
        try {
          const jpeg = await sharp(bytes, { limitInputPixels: 16e6, failOn: "warning" }).rotate().resize(1440, 1440, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
          result.push(jpeg);
        } catch {
          throw invalid;
        }
      }
      return result;
    }
    function changes(body) {
      if (!Object.hasOwn(body, "reply") && !Object.hasOwn(body, "status")) {
        throw new HttpError(400, "Ch\u1ECDn tr\u1EA1ng th\xE1i ho\u1EB7c \u0111i\u1EC1n ph\u1EA3n h\u1ED3i.");
      }
      if (body.status !== void 0 && (typeof body.status !== "string" || !Object.hasOwn(transitions, body.status))) {
        throw new HttpError(400, "Tr\u1EA1ng th\xE1i kh\xF4ng h\u1EE3p l\u1EC7.");
      }
      if (body.updatedAt !== void 0 && !Number.isSafeInteger(body.updatedAt)) {
        throw new HttpError(400, "M\u1ED1c c\u1EADp nh\u1EADt kh\xF4ng h\u1EE3p l\u1EC7.");
      }
      const reply = body.reply === void 0 ? void 0 : field(body.reply, 1e3, "Ph\u1EA3n h\u1ED3i");
      return { status: body.status, reply, updatedAt: body.updatedAt };
    }
    function filters(params) {
      const kind = params.get("kind");
      const status = params.get("status");
      const code = field(params.get("code"), 10, "M\xE3 s\u1EA3n ph\u1EA9m").toUpperCase();
      const query = field(params.get("q"), 150, "T\u1EEB kh\xF3a");
      const limit = Number(params.get("limit") || 30);
      const offset = Number(params.get("offset") || 0);
      if (kind && !kinds.includes(kind) || status && status !== "active" && !Object.hasOwn(transitions, status) || code && !/^K?\d{1,9}$/.test(code) || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
        throw new HttpError(400, "Ki\u1EC3m tra l\u1EA1i b\u1ED9 l\u1ECDc v\xE0 s\u1ED1 l\u01B0\u1EE3ng y\xEAu c\u1EA7u.");
      }
      return { kind, status, code, query, limit, offset };
    }
    module2.exports = { HttpError, requestFields, preparePhotos, changes, filters, transitions };
  }
});

// web/template/assets/catalog-tools.js
var require_catalog_tools = __commonJS({
  "web/template/assets/catalog-tools.js"(exports2, module2) {
    "use strict";
    (function(root) {
      const names = ["Chu\xF4i", "Ng\u1ECDn", "Nguy\xEAn b\u1ED9", "Ph\xE1", "Nh\u1EA3y", "Bao"];
      const fold = (text) => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replaceAll("\u0111", "d").replace(/[^\p{L}\d]+/gu, " ").trim();
      const joint = (text) => fold(text).replaceAll(" ", "");
      const money = (amount) => amount > 0 ? Number(amount).toLocaleString("vi-VN") + " \u20AB" : "H\u1ECFi gi\xE1";
      function price(p) {
        if (p.status === "daban") return 0;
        if (p.displayPrice) return Number(p.displayPrice);
        const original = Number(p.webPrice);
        if (!(original > 0)) return 0;
        const marked = original * 1.03;
        const rounded = Math.ceil(marked / 1e5) * 1e5;
        return rounded <= original * 1.05 ? rounded : Math.ceil(marked / 5e4) * 5e4;
      }
      function categories(p) {
        const type = fold(p.type);
        const list = [];
        if (/chuoi|butt/.test(type)) list.push("Chu\xF4i");
        if (/ngon|shaft|carbon/.test(type)) list.push("Ng\u1ECDn");
        if (/full|nguyen/.test(type) || p.full) list.push("Nguy\xEAn b\u1ED9");
        if (/pha|break/.test(type)) list.push("Ph\xE1");
        if (/nhay|jump/.test(type)) list.push("Nh\u1EA3y");
        if (/bao|case|tui/.test(type)) list.push("Bao");
        return list;
      }
      const cache = /* @__PURE__ */ new WeakMap();
      function index(p) {
        if (!cache.has(p)) {
          const terms = [p.code, p.name, p.type, p.brand, p.material, p.joint, p.tip, p.tipMm, p.size];
          const text = fold(terms.join(" "));
          cache.set(p, { tags: categories(p), brand: fold(p.brand), joint: joint(p.joint), text, compact: text.replaceAll(" ", ""), price: price(p) });
        }
        return cache.get(p);
      }
      function lookup(list, { query = "", category = "", brand = "", pin = "", min = 0, max = 0, sort = "new", ready = false }, held = /* @__PURE__ */ new Set()) {
        const words = fold(query).split(" ").filter(Boolean);
        const brandKey = fold(brand), pinKey = joint(pin);
        const filtered = list.filter((p) => {
          const row = index(p);
          if (category && !row.tags.includes(category)) return false;
          if (brand && row.brand !== brandKey) return false;
          if (pin && (!p.jointVerified || row.joint !== pinKey)) return false;
          if (ready && held.has(p.code)) return false;
          if ((min || max) && (!row.price || row.price < min || max && row.price > max)) return false;
          if (/^#K?\d+$/i.test(query.trim())) {
            const wanted = query.trim().slice(1).toUpperCase();
            return p.code === wanted || Number(p.code) === Number(wanted);
          }
          return words.every((word) => row.text.includes(word) || word.length > 2 && row.compact.includes(word));
        });
        return filtered.sort((a, b) => {
          const x = index(a).price, y = index(b).price;
          if (sort === "low" || sort === "high") {
            if (!x || !y) return Number(!x) - Number(!y);
            return sort === "low" ? x - y : y - x;
          }
          if (sort === "condition") return (b.condition || 0) - (a.condition || 0);
          return (b.updatedAt || 0) - (a.updatedAt || 0) || b.code.localeCompare(a.code, "en", { numeric: true });
        });
      }
      function featured(list, showcase, held) {
        if (showcase?.show === false) return [];
        const live = list.filter((p) => p.photos?.length && !held.has(p.code));
        const chosen = (showcase?.codes || []).map((code) => live.find((p) => p.code === code)).filter(Boolean);
        if (chosen.length) return chosen;
        const score = (p) => {
          const tags = index(p).tags;
          const type = tags.includes("Nguy\xEAn b\u1ED9") ? 20 : tags.includes("Chu\xF4i") ? 10 : 0;
          return type + Math.min(8, p.photos.length) + Number(!!p.condition);
        };
        const seen = /* @__PURE__ */ new Set();
        return live.sort((a, b) => score(b) - score(a)).filter((p) => {
          const key = p.photos[0].src || p.photos[0].thumb;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }).slice(0, 3);
      }
      function related(target, list, held) {
        const base = index(target);
        const score = (p) => {
          const row = index(p);
          let value = row.tags.some((t) => base.tags.includes(t)) ? 7 : 0;
          if (row.brand && row.brand === base.brand) value += 3;
          if (p.jointVerified && target.jointVerified && row.joint && row.joint === base.joint) value += 2;
          if (row.price && base.price) value += 1 - Math.abs(row.price - base.price) / Math.max(row.price, base.price);
          return value;
        };
        return list.filter((p) => p.code !== target.code && !held.has(p.code)).map((p) => ({ p, rank: score(p) })).sort((a, b) => b.rank - a.rank).slice(0, 4).map((entry) => entry.p);
      }
      function facts(p) {
        const tags = index(p).tags;
        const rows = [["Lo\u1EA1i", p.type], ["H\xE3ng", p.brand]];
        if (tags.includes("Bao")) rows.push(["K\xEDch c\u1EE1", p.size]);
        else {
          rows.push(["Ren", p.joint && (p.jointVerified ? p.joint : p.joint + " \xB7 C\u1EA7n ki\u1EC3m tra")]);
          if (p.spa != null) rows.push(["Spa", p.spa ? "\u0110\xE3 spa" : "Ch\u01B0a spa"]);
          if (p.tipMm || tags.includes("Ng\u1ECDn")) rows.push(["\u0110\u01B0\u1EDDng k\xEDnh t\u1EA9y", p.tipMm && p.tipMm + " mm"]);
          if (p.tip || !tags.includes("Chu\xF4i")) rows.push(["\u0110\u1EA7u t\u1EA9y", p.tip]);
          if (p.material || tags.includes("Ng\u1ECDn")) rows.push(["Ch\u1EA5t li\u1EC7u", p.material]);
        }
        rows.push(["T\xECnh tr\u1EA1ng", p.condition && p.condition + "%"]);
        return rows;
      }
      const api = { fold, joint, names, categories, lookup, featured, related, facts, price, money };
      if (typeof module2 !== "undefined" && module2.exports) module2.exports = api;
      else root.LCCatalog = api;
    })(globalThis);
  }
});

// web/template/assets/advisor.js
var require_advisor = __commonJS({
  "web/template/assets/advisor.js"(exports2, module2) {
    "use strict";
    (function(root) {
      const fold = (value) => String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
      const words = (value) => fold(value).replace(/[^a-z0-9]+/g, " ").trim();
      const contains = (text, term) => term && (" " + text + " ").includes(" " + term + " ");
      const catalog = typeof module2 === "object" && module2.exports ? require_catalog_tools() : root.LCCatalog;
      const number = (value) => Number(value.replace(",", "."));
      const money = catalog.money;
      function amount(token, scale = 1e6) {
        const s = token.replace(/\s/g, "");
        const millions = s.match(/^(\d{1,3}(?:[.,]\d{1,2})?)(?:trieu|tr|cu|m)(ruoi|\d{0,3})$/);
        if (millions) {
          const tail = millions[2];
          return Math.round(number(millions[1]) * 1e6) + (tail === "ruoi" ? 5e5 : Number(tail.padEnd(6, "0")));
        }
        if (/^\d+(?:k|nghin|ngan)$/.test(s)) return parseInt(s, 10) * 1e3;
        if (/^\d{1,3}([.,]\d{1,2})?$/.test(s)) return Math.round(number(s) * scale);
        return Number(s.replace(/[.,]|vnd|d$/g, ""));
      }
      function budgetOf(input) {
        const text = fold(input).replace(/[–—]/g, "-").replaceAll("\u2265", ">=").replaceAll("\u2264", "<=").replace(
          /\b(\d{1,3})\s*(trieu|tr|m|cu)\s*(\d{1,3})(?:\s*(k|nghin|ngan))?\b(?![.,]\d|\s*(?:\/|%|mm|oz|g\b))/g,
          (_, whole, unit, fraction, thousands) => whole + unit + (thousands ? fraction.padStart(3, "0") : fraction)
        );
        const none = { min: 0, max: 0 };
        if (/\bbu(?: them| khoang| tu| duoi| tam| toi da| khong qua| nhieu nhat| tren| duoc)*\s+\d/.test(text)) {
          return { ...none, trade: true };
        }
        const token = /\b(?:\d{1,3}(?:[.,]\d{1,2})?\s*(?:trieu|tr|m|cu)(?:\s*ruoi|\d{1,3})?|\d{1,4}\s*(?:k|nghin|ngan)|(?:\d{1,3}(?:[., ]\d{3}){1,2}|\d{5,9})(?:\s*(?:d|vnd))?)\b/g;
        const matches = [...text.matchAll(token)].filter((m) => {
          if (/^\d+$/.test(m[0]) && /\bma (?:so )?$/.test(text.slice(0, m.index))) return false;
          const value2 = amount(m[0]);
          return value2 > 0 && value2 <= 1e9 && text[m.index - 1] !== "#";
        });
        const last = matches.at(-1);
        if (!last) {
          const band = text.match(/\b(?:ngan sach|tam|tu|gia|khoang) (\d{1,3}(?:[.,]\d{1,2})?)\s*(?:-|den|toi)\s*(\d{1,3}(?:[.,]\d{1,2})?)(?=$|[,.!?](?: |$)| (?:thoi|nhe|nha|a|la|cho)\b)/);
          if (band) return { min: amount(band[1]), max: amount(band[2]) };
          const bare = text.match(/\b(?:ngan sach|tam|toi da|gia duoi|khoang) (\d{1,3}(?:[.,]\d{1,2})?)(?=$|[,.!?](?: |$)| (?:thoi|do lai|nhe|nha|a|la|cho)\b)/);
          return bare ? { min: 0, max: amount(bare[1]) } : none;
        }
        const before = text.slice(0, last.index);
        const value = amount(last[0]);
        const previous = matches.at(-2);
        const strictMin = (prefix) => /(?:\b(?:tren|hon) |>\s*)$/.test(prefix) && !/\b(?:khong|thap) hon $/.test(prefix);
        const strictMax = /(?:\b(?:duoi|thap hon|chua toi) |<\s*)$/.test(before);
        const left = before.replace(/(?:\b(?:duoi|thap hon|chua toi|toi da|khong qua|khong hon) |<=?\s*)$/, "");
        const separator = left.match(left === before ? /(?:-|\bden|\btoi)\s*$/ : /(?:-|,|\bden|\btoi|\bva)\s*$/);
        if (separator) {
          const start = left.slice(0, separator.index).trimEnd();
          if (previous && previous.index + previous[0].length === start.length) {
            return { min: amount(previous[0]), max: value, strictMin: strictMin(text.slice(0, previous.index)), strictMax };
          }
          const simple = start.match(/(?:^|[\s>=])(\d{1,3}(?:[.,]\d{1,2})?)$/);
          if (simple) {
            const scale = /k|nghin|ngan/.test(last[0]) ? 1e3 : 1e6;
            return { min: amount(simple[1], scale), max: value, strictMin: strictMin(start.slice(0, -simple[1].length)), strictMax };
          }
        }
        const minimum = /(?:\b(?:tu|tren|hon|toi thieu|it nhat|khong duoi) |>=?\s*)$/.test(before) && !/\b(?:khong|thap) hon $/.test(before);
        if (minimum || /^ (?:tro len|do len)\b/.test(text.slice(last.index + last[0].length))) {
          return { min: value, max: 0, strictMin: strictMin(before) };
        }
        return { min: 0, max: value, strictMax };
      }
      const kinds = [
        ["Nguy\xEAn b\u1ED9", /\b(?:full|nguyen (?:cay|co|bo)|ca bo|tron bo|ca cay|chuoi (?:va )?ngon|ngon va chuoi|co hoan chinh|co choi|gay choi)\b/],
        ["Chu\xF4i", /\b(?:chuoi|butt)\b/],
        ["Ng\u1ECDn", /\b(?:ngon|shaft)\b/],
        ["Ph\xE1 nh\u1EA3y", /\b(?:pha (?:va )?nhay|break jump|jump break)\b/],
        ["Ph\xE1", /\b(?:pha|break)\b/],
        ["Nh\u1EA3y", /\b(?:nhay|jump)\b/],
        ["Bao", /\b(?:bao(?! (?:nhieu|gia|gio|minh|em|anh|lai|cho))|tui dung|case)\b/]
      ];
      const brandNames = [
        "Mezz",
        "Peri",
        "Predator",
        "Cuetec",
        "JFlowers",
        "Fury",
        "HOW",
        "Rhino",
        "Konllen",
        "Mit",
        "Longoni",
        "Exceed",
        "David Loman",
        "McDermott",
        "Jacoby",
        "Lucasi"
      ];
      const normalizeName = (s) => words(s).replace(/\bj flowers\b/g, "jflowers").replace(/\b(?:dvlm|dvl)\b/g, "david loman").replace(/\bpre\b/g, "predator").replace(/\b(ps|ec|jf|wx|sp|bk|ex|ecp) (\d+)\b/g, "$1$2");
      const jointNames = [
        "Uni-loc",
        "Radial",
        "Wavy II",
        "Wavy",
        "United",
        "3/8\xD710",
        "3/8\xD711",
        "5/16\xD714",
        "5/16\xD718"
      ];
      const jointName = (s) => words(fold(s).replace(/\buni[ -]?loc\b/g, "uniloc").replace(/\bwavy[ -]?(?:2|ii)\b/g, "wavy2").replace(/\b(\d+)\s*\/\s*(\d+)\s*[x×-]\s*(\d+)\b/g, "$1/$2x$3"));
      const materialName = (s) => words(s).replace(/\b(?:cacbon|cabon|capbon|cb)\b/g, "carbon").replace(/\b(?:maple|wood)\b/g, "go");
      const knownOptions = (list, normalize) => [...new Map(list.filter(Boolean).map((s) => [normalize(s), s])).values()];
      function parseBrands(wanted, products) {
        const brands = [], excluded = [];
        let preferred = false;
        for (const brand of knownOptions([...products.map((p) => p.brand), ...brandNames], normalizeName)) {
          const term = normalizeName(brand);
          if (!contains(wanted, term)) continue;
          const prefix = (" " + wanted + " ").split(" " + term + " ")[0];
          if (/\b(?:(?:khong|ko|k|dung)(?: thich| lay| muon| chon| phai)?|tru|bo qua)(?: hang)?$/.test(prefix)) {
            excluded.push(brand);
          } else {
            brands.push(brand);
            if (/\b(?:uu tien|thien ve|thich)(?: hang| chuoi| ngon)?$/.test(prefix)) preferred = true;
          }
        }
        return { brands, excluded, preferred };
      }
      function parseQuery(query, products = []) {
        const text = fold(String(query || "").slice(0, 400).replace(/cũ/gi, "secondhand")).replace(/\b(ngon|chuoi) (?:dang co|dang dung|hien tai|cua minh|cua toi|cua em|cua anh)\b/g, "giu $1").replace(/\b(ngon|chuoi)(?: secondhand)? (?:van )?giu lai\b/g, "giu $1").replace(/\b(?:da co|dang co|co san) (?:mot )?(?:cai |cay )?(ngon|chuoi)\b/g, "giu $1");
        const range = budgetOf(text);
        const owned = /\b(?:giu(?: lai)?|dang (?:dung|danh|choi|co)|da co|co san|lap (?:cho|voi)|cho|ghep voi) (?:cai |cay )?(ngon|chuoi)\b.*?(?=\b(?:tim|mua|doi|thay|muon|can|lay|kiem|len doi|chon|uu tien)\b|[,;.!?]|$)/g;
        const keep = owned.exec(text)?.[1];
        const target = text.replace(owned, "").replace(/\bdang (?:dung|danh|choi|co) .*?(?=\b(?:muon|mua|tim|doi|len doi|len|chuyen|can|thay)\b)/g, "");
        const wanted = normalizeName(target);
        const code = text.match(/(?:\bma (?:so )?#?|#)(k?\d{1,9})\b/) || text.match(/^(k?\d{1,4})$/);
        const type = kinds.find(([, re]) => re.test(wanted))?.[0] || (keep === "ngon" ? "Chu\xF4i" : keep ? "Ng\u1ECDn" : "");
        const models = wanted.match(/\b(?:[a-z]{1,6}\d{1,4}[a-z]?|revo|cynergy|ignite|bk rush|vantage|exa|314 3)\b/g) || [];
        const model = code ? "" : models.find((v) => !/^(?:wavy|tr|trieu)\d/.test(v)) || "";
        const verified = products.filter((p) => p.jointVerified === true && p.joint).map((p) => p.joint);
        const jointQuery = jointName(text.replace(/\b\d+(?:[.,]\d+)?\s*(?:trieu|tr|m|cu|k|nghin|ngan)\d*\b/g, " "));
        const joints = knownOptions([...verified, ...jointNames], jointName).filter((j) => contains(jointQuery, jointName(j))).sort((a, b) => jointName(b).length - jointName(a).length);
        const variant = jointQuery.match(/\b(?:wavy (?:iii|iv|v|[3-9])|(?:radial|uniloc|\d+ \d+x\d+) (?:pro|modified|mod|mini|quick release|sport))\b/);
        const unverifiedVariant = variant && !joints.some((j) => jointName(j) === variant[0]);
        const material = ["Carbon", "G\u1ED7"].find((m) => contains(materialName(target), materialName(m))) || "";
        const tip = target.match(/\b(\d{1,2}(?:[.,]\d{1,2})?)\s*mm\b/) || type === "Ng\u1ECDn" && target.match(/\b(1[0-4][.,]\d{1,2})\b(?!\s*(?:tr|m|cu|oz|g|%))/);
        const weight = target.match(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*(g|gram|gam|oz)\b/);
        const condition = target.match(/\b(\d{2}|100)\s*%/);
        const criteria = {
          ...range,
          ...parseBrands(wanted, products),
          type,
          material,
          model,
          joint: joints[0] || "",
          code: code ? code[1].toUpperCase() : "",
          near: /\b(?:tam|khoang|quanh|xap xi) \d/.test(text),
          unknownJoint: !!unverifiedVariant || !joints.length && /\b(?:ren|taro) (?!nao|gi|chua|khong|cua|do|gan|phu hop|vua|co|lap|kieu gi|mua|tam|duoi|gia|khoang|can)(?:[a-z]{2,}|\d+\/\d+)/.test(text),
          tipMm: tip ? number(tip[1]) : 0,
          weightG: weight ? Math.round(number(weight[1]) * (weight[2] === "oz" ? 28.3495 : 1)) : 0,
          condition: condition ? Number(condition[1]) : 0,
          needJoint: !!keep || /\b(?:ren|taro|lap vua|lap duoc|tuong thich)\b/.test(words(text)),
          feel: /\b(?:dam|nhe|nang|mem|cung|chac|em) tay\b|\b(?:cam giac|do bat|do bat bong|do deflect)\b/.test(words(text))
        };
        if (!labels(criteria).length && wanted && products.some((p) => contains(normalizeName(p.name), wanted))) criteria.model = wanted;
        return criteria;
      }
      function labels(c) {
        const parts = [
          c.code && "#" + c.code,
          c.type,
          c.model.toUpperCase(),
          c.material,
          !c.unknownJoint && c.joint && "Ren " + c.joint,
          c.tipMm && c.tipMm + " mm",
          c.weightG && "Kho\u1EA3ng " + c.weightG + " g",
          c.condition && "T\u1EEB " + c.condition + "%"
        ];
        if (c.brands.length) parts.push((c.preferred ? "\u01AFu ti\xEAn " : "") + c.brands.join(" ho\u1EB7c "));
        if (c.excluded.length) parts.push("B\u1ECF qua " + c.excluded.join(", "));
        if (c.min) parts.push((c.strictMin ? "Tr\xEAn " : "T\u1EEB ") + money(c.min));
        if (c.max) parts.push((c.strictMax ? "D\u01B0\u1EDBi " : "T\u1ED1i \u0111a ") + money(c.max));
        return parts.filter(Boolean);
      }
      function inStock(products, held) {
        const reserved = new Set(held || []);
        return products.filter((p) => p?.status === "ban" && /^K?\d{1,9}$/.test(p.code) && !reserved.has(p.code));
      }
      function matchProduct(p, c, photo) {
        const value = catalog.price(p);
        const price = Number.isSafeInteger(value) && value > 0 ? value : 0;
        const types = catalog.categories(p);
        if (c.code && c.code.replace(/^0+/, "") !== p.code.replace(/^0+/, "")) return;
        if (c.type === "Ph\xE1 nh\u1EA3y") {
          if (!types.includes("Ph\xE1") || !types.includes("Nh\u1EA3y")) return;
        } else if (c.type && !types.includes(c.type)) return;
        if (!photo && !c.type && !c.code && !c.model && !c.brands.length && types.includes("Bao")) return;
        if (c.min && price < c.min + (c.strictMin ? 1 : 0)) return;
        if (c.max && (!price || price > c.max - (c.strictMax ? 1 : 0))) return;
        if (c.joint && (p.jointVerified !== true || jointName(p.joint) !== jointName(c.joint))) return;
        if (c.condition && !(p.condition >= c.condition)) return;
        if (c.tipMm && p.tipMm !== c.tipMm) return;
        const component = c.type === "Ng\u1ECDn" ? p.profile?.shaftG : c.type === "Chu\xF4i" ? p.profile?.buttG : 0;
        const weight = component || p.profile?.weightG;
        if (c.weightG && !(Math.abs(weight - c.weightG) <= 5)) return;
        const title = normalizeName(p.name);
        if (c.model && !contains(title, c.model)) return;
        if (c.material && !contains(materialName(p.material || [p.type, p.name].join(" ")), materialName(c.material))) return;
        const sameBrand = (name) => p.brand ? normalizeName(name) === normalizeName(p.brand) : contains(title, normalizeName(name));
        if (c.excluded.some(sameBrand)) return;
        const brand = c.brands.find(sameBrand);
        if (c.brands.length && !brand && !c.preferred) return;
        const facts = [
          p.type,
          p.brand,
          p.material,
          p.tipMm && p.tipMm + " mm",
          weight && weight + " g",
          p.condition && p.condition + "%",
          p.joint && p.jointVerified === true && "Ren " + p.joint
        ].filter(Boolean);
        const caveats = [];
        if (!price) caveats.push("C\u1EA7n h\u1ECFi gi\xE1");
        if (c.brands.length && !brand) caveats.push(p.brand ? "Kh\xE1c h\xE3ng \u01B0u ti\xEAn" : "C\u1EA7n h\u1ECFi h\xE3ng");
        if ((types.includes("Chu\xF4i") || types.includes("Ng\u1ECDn") || c.needJoint) && !(p.joint && p.jointVerified === true)) {
          caveats.push("C\u1EA7n x\xE1c nh\u1EADn ren");
        }
        if (!p.condition && !types.includes("Bao")) caveats.push("C\u1EA7n h\u1ECFi t\xECnh tr\u1EA1ng");
        if (p.profile?.straightness === "bent") caveats.push("C\xF3 \u0111\u1ED9 cong");
        if (p.profile?.straightness === "slight") caveats.push("H\u01A1i cong");
        if (p.profile?.marks?.length) caveats.push("C\xF3 \u1EA3nh \u0111\xE1nh d\u1EA5u t\xECnh tr\u1EA1ng");
        const saving = c.max && price && c.max > price ? "D\u01B0 " + money(c.max - price) + " so v\u1EDBi ng\xE2n s\xE1ch" : "";
        return {
          code: p.code,
          name: p.name,
          thumb: p.photos?.[0]?.thumb,
          price,
          facts,
          saving,
          caveats,
          priority: (brand ? 8 : 0) + (price ? 4 : 0) + (p.jointVerified === true && p.joint ? 2 : 0) + (p.condition ? 1 : 0)
        };
      }
      function recommend(products, query, { held = [], distances } = {}) {
        const list = inStock(products, held);
        const criteria = parseQuery(query, list);
        const terms = labels(criteria);
        const notices = [];
        if (criteria.trade) notices.push("LC c\u1EA7n xem c\xE2y c\u0169 \u0111\u1EC3 t\xEDnh ti\u1EC1n b\xF9. Gi\xE1 b\xEAn d\u01B0\u1EDBi l\xE0 gi\xE1 tr\u1ECDn m\xF3n.");
        if (criteria.unknownJoint) {
          notices.push("LC c\u1EA7n ki\u1EC3m tra th\xEAm lo\u1EA1i ren n\xE0y. B\u1EA1n c\xF3 th\u1EC3 g\u1EEDi \u1EA3nh kh\u1EDBp n\u1ED1i khi \u0111\u1EB7t t\xECm.");
          return { criteria, terms, notices, results: [] };
        }
        if (criteria.joint) notices.push("Ch\u1EC9 l\u1ECDc theo ren \u0111\xE3 x\xE1c nh\u1EADn. N\xEAn th\u1EED l\u1EAFp tr\u01B0\u1EDBc khi ch\u1ED1t.");
        if (criteria.needJoint && !criteria.joint) notices.push("Cho LC bi\u1EBFt t\xEAn ren ho\u1EB7c g\u1EEDi \u1EA3nh kh\u1EDBp n\u1ED1i \u0111\u1EC3 ki\u1EC3m tra \u0111\u1ED9 v\u1EEBa.");
        if (criteria.feel) notices.push("C\u1EA3m gi\xE1c \u0111\xE1nh t\xF9y ng\u01B0\u1EDDi. B\u1EA1n c\xF3 th\u1EC3 nh\u1EDD LC t\u01B0 v\u1EA5n ho\u1EB7c h\u1EB9n th\u1EED.");
        if (criteria.weightG) notices.push("Kh\u1ED1i l\u01B0\u1EE3ng trong kho\u1EA3ng \xB15 g.");
        if (criteria.max && criteria.min > criteria.max) notices.push("B\u1EA1n ki\u1EC3m tra l\u1EA1i hai \u0111\u1EA7u kho\u1EA3ng gi\xE1 nh\xE9.");
        if (!terms.length && !distances) return { criteria, terms, notices, results: [], unclear: true };
        const matches = list.map((p) => matchProduct(p, criteria, !!distances)).filter(Boolean).filter((p) => !distances || distances.has(p.code));
        matches.sort((a, b) => {
          if (distances) return distances.get(a.code) - distances.get(b.code);
          const priceOrder = criteria.near && criteria.max ? b.price - a.price : (a.price || Infinity) - (b.price || Infinity);
          return b.priority - a.priority || priceOrder || a.code.localeCompare(b.code);
        });
        return { criteria, terms, notices, results: matches.slice(0, 3) };
      }
      const side = 48;
      function signature(pixels) {
        const histogram = new Float32Array(64 + 8);
        let total = 0;
        for (let y = 1; y < side; y++) {
          for (let x = 1; x < side; x++) {
            const i = (y * side + x) * 4;
            const weight = pixels[i + 3] / 255 * (Math.abs(x - 24) < 10 || Math.abs(y - 24) < 10 ? 3 : 1);
            const bin = (pixels[i] >> 6) * 16 + (pixels[i + 1] >> 6) * 4 + (pixels[i + 2] >> 6);
            histogram[bin] += weight;
            let change = 0;
            for (let j = i; j < i + 3; j++) {
              change += Math.abs(pixels[j] - pixels[j - 4]) + Math.abs(pixels[j] - pixels[j - side * 4]);
            }
            histogram[64 + Math.min(7, Math.floor(change / 48))] += weight * 0.4;
            total += weight;
          }
        }
        if (!total) throw Error("\u1EA2nh tr\u1ED1ng");
        return histogram.map((n) => n / total);
      }
      function distance(a, b) {
        return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0);
      }
      function thumbUrl(path, imageUrl) {
        if (!/^\/?(?:assets\/)?img\/[\w-]+\.(?:webp|png|jpe?g)$/i.test(path)) return "";
        try {
          const url = new URL(imageUrl(path), document.baseURI);
          if (url.origin === location.origin && /^https?:$/.test(url.protocol)) return url.href;
        } catch {
        }
        return "";
      }
      async function readImage(src, signal, canvas = document.createElement("canvas")) {
        const image = new Image();
        const stop = () => image.removeAttribute("src");
        if (signal.aborted) throw Error("\u0110\xE3 d\u1EEBng");
        const timeout = setTimeout(stop, 8e3);
        signal.addEventListener("abort", stop, { once: true });
        try {
          image.src = src;
          await image.decode();
          canvas.width = canvas.height = side;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(image, 0, 0, side, side);
          return signature(context.getImageData(0, 0, side, side).data);
        } finally {
          clearTimeout(timeout);
          signal.removeEventListener("abort", stop);
        }
      }
      async function compareImages({ sample, candidates, imageUrl, active, signal, progress, cache }) {
        const distances = /* @__PURE__ */ new Map();
        let index = 0;
        let done = 0;
        async function worker() {
          while (active() && index < candidates.length) {
            const item = candidates[index++];
            const src = thumbUrl(item.thumb, imageUrl);
            if (src) {
              try {
                const data = cache.get(src) || await readImage(src, signal);
                cache.set(src, data);
                distances.set(item.code, distance(sample, data));
              } catch {
              }
            }
            if (active()) progress(++done);
          }
        }
        await Promise.all([worker(), worker(), worker()]);
        return distances;
      }
      function element(tag, style, text) {
        const node = document.createElement(tag);
        if (style) node.className = "adv-" + style;
        if (text) node.textContent = text;
        return node;
      }
      function button(label, action, style = "chip") {
        const node = element("button", style, label);
        node.type = "button";
        node.addEventListener("click", action);
        return node;
      }
      function group(label) {
        const row = element("div", "row");
        row.role = "group";
        row.setAttribute("aria-label", label);
        return row;
      }
      function guide(panel, search, products, run) {
        const steps = [
          { key: "type", prompt: "Ch\u1ECDn t\u1EEBng b\u01B0\u1EDBc", choices: kinds.map(([name]) => name) },
          { key: "budget", prompt: "B\u1EA1n mu\u1ED1n chi t\u1ED1i \u0111a bao nhi\xEAu?", choices: [3, 5, 7, 10, 15].map((n) => n + " tri\u1EC7u") },
          { key: "joint", prompt: "B\u1EA1n c\u1EA7n ren n\xE0o?", choices: knownOptions(
            [...products.filter((p) => p.jointVerified === true).map((p) => p.joint), ...jointNames.slice(0, 5)],
            jointName
          ) },
          { key: "material", prompt: "B\u1EA1n th\xEDch ng\u1ECDn ch\u1EA5t li\u1EC7u n\xE0o?", choices: ["G\u1ED7", "Carbon"] }
        ];
        const selected = {};
        const history = [];
        function show(i) {
          const isShaft = selected.type === "Ng\u1ECDn";
          if (i === 2 && !isShaft && selected.type !== "Chu\xF4i") i = steps.length;
          if (i === 3 && !isShaft) i = steps.length;
          search.value = Object.values(selected).filter(Boolean).join(", ");
          if (i === steps.length) {
            run();
            return;
          }
          const step = steps[i];
          const prompt = element("h3", "title", step.prompt);
          const options = group(step.prompt);
          function choose(choice) {
            selected[step.key] = choice;
            history.push(i);
            show(i + 1);
          }
          for (const option of step.choices) options.append(button(option, () => choose(option)));
          if (i !== 0) options.append(button(i === 2 ? "Ch\u01B0a r\xF5 ren" : "B\u1ECF qua", () => choose("")));
          panel.replaceChildren(prompt, options);
          if (i === 0 || i === 2) {
            const help = element("details", "help");
            help.append(element("summary", "", i === 0 ? "N\xEAn ch\u1ECDn chu\xF4i, ng\u1ECDn hay nguy\xEAn b\u1ED9?" : "C\xE1ch ki\u1EC3m tra ren"));
            if (i === 0) {
              help.append(element("p", "note", "Nguy\xEAn b\u1ED9 g\u1ED3m chu\xF4i c\u1EA7m v\xE0 ng\u1ECDn ti\u1EBFp x\xFAc bi. Mu\u1ED1n gi\u1EEF ng\u1ECDn hi\u1EC7n t\u1EA1i, ch\u1ECDn chu\xF4i. Mu\u1ED1n gi\u1EEF chu\xF4i, ch\u1ECDn ng\u1ECDn."));
            }
            help.append(element("p", "note", "Ki\u1EC3m tra t\xEAn ren tr\xEAn th\xF4ng s\u1ED1 c\xE2y \u0111ang d\xF9ng v\xE0 \u0111\u1ED1i chi\u1EBFu \u0111\xFAng phi\xEAn b\u1EA3n. Ch\u01B0a r\xF5 ren, ch\u1EE5p c\u1EADn hai m\u1EB7t kh\u1EDBp n\u1ED1i \u0111\u1EC3 LC xem tr\u01B0\u1EDBc khi l\u1EAFp."));
            panel.append(help);
          }
          if (history.length) {
            panel.append(button("\u2190 Quay l\u1EA1i", () => {
              const back = history.pop();
              delete selected[steps[back].key];
              show(back);
            }, "text"));
          }
        }
        show(0);
      }
      function resultCard(item, options, ask) {
        const article = element("article", "result");
        const open = () => options.openProduct(item.code);
        const picture = button("", open, "cover");
        picture.setAttribute("aria-label", "Xem #" + item.code);
        picture.tabIndex = -1;
        const src = thumbUrl(item.thumb, options.imageUrl);
        if (src) {
          const image = element("img");
          image.alt = "";
          image.src = src;
          image.addEventListener("error", () => {
            picture.hidden = true;
          }, { once: true });
          picture.append(image);
        } else picture.hidden = true;
        const body = element("div", "body");
        const name = button(item.name + " \xB7 #" + item.code, open, "name");
        const price = element("strong", "price", money(item.price));
        body.append(name, price);
        if (item.facts.length) body.append(element("p", "facts", item.facts.join(" \xB7 ")));
        if (item.saving) body.append(element("p", "saving", item.saving));
        if (item.caveats.length) body.append(element("p", "note", item.caveats.join(" \xB7 ")));
        const actions = group("L\u1EF1a ch\u1ECDn cho #" + item.code);
        actions.append(button("Xem chi ti\u1EBFt", open, "text"), button("H\u1ECFi LC", () => ask("inquiry", item.code), "text"));
        body.append(actions);
        article.append(picture, body);
        return article;
      }
      function render(panel, options, query, advice, restart, photoNote) {
        const { criteria, results, notices, terms, unclear } = advice;
        const ask = (kind, code = "") => {
          const message = query || "M\xECnh c\u1EA7n t\u01B0 v\u1EA5n ch\u1ECDn c\u01A1 theo \u1EA3nh.";
          options.request(kind, { code, message, budget: criteria.max || void 0 });
        };
        const heading = results.length ? "G\u1EE3i \xFD cho b\u1EA1n" : unclear ? "B\u1EA1n th\u1EED n\xF3i r\xF5 h\u01A1n nh\xE9" : "Ch\u01B0a t\xECm th\u1EA5y m\u1EABu ph\xF9 h\u1EE3p";
        const head = element("div", "head");
        head.append(element("h3", "title", heading), button("Ch\u1ECDn l\u1EA1i", restart, "text"));
        panel.replaceChildren(head);
        if (terms.length) panel.append(element("p", "terms", terms.join(" \xB7 ")));
        if (photoNote) panel.append(element("p", "note", photoNote));
        if (notices.length) panel.append(element("p", "note", notices.join(" ")));
        if (!results.length) {
          const text = unclear ? "Th\u1EED nh\u1EADp h\xE3ng, m\xE3 c\xE2y ho\u1EB7c m\u1EE9c gi\xE1. V\xED d\u1EE5 \u201CChu\xF4i Peri d\u01B0\u1EDBi 7 tri\u1EC7u\u201D." : "B\u1EA1n c\xF3 th\u1EC3 \u0111\u1ED5i ti\xEAu ch\xED ho\u1EB7c nh\u1EDD LC t\xECm v\xE0 b\xE1o khi c\xF3 h\xE0ng.";
          panel.append(element("p", "explain", text));
          panel.append(button(
            unclear ? "Nh\u1EDD LC t\u01B0 v\u1EA5n" : "\u0110\u1EB7t t\xECm theo y\xEAu c\u1EA7u",
            () => ask(unclear ? "inquiry" : "hunt"),
            "primary"
          ));
          return;
        }
        if (results.length > 1) {
          panel.append(button("So s\xE1nh " + results.length + " m\u1EABu", () => options.compare(results.map((p) => p.code)), "chip"));
        }
        for (const item of results) panel.append(resultCard(item, options, ask));
        panel.append(button("Nh\u1EDD LC t\xECm th\xEAm m\u1EABu kh\xE1c", () => ask("hunt"), "text"));
      }
      function mount(container, options) {
        const products = inStock(options.products || [], options.held);
        const widget = element("div");
        widget.className = "lc-advisor";
        const form = element("form", "form");
        const label = element("label", "label", "B\u1EA1n \u0111ang t\xECm c\xE2y c\u01A1 th\u1EBF n\xE0o?");
        const search = element("textarea", "search");
        search.rows = 2;
        search.maxLength = 400;
        search.placeholder = "V\xED d\u1EE5, m\xECnh c\u1EA7n chu\xF4i Peri ren Radial, t\u1EA7m 7 tri\u1EC7u";
        search.value = String(options.initialQuery || "").trim().slice(0, 400);
        search.enterKeyHint = "search";
        label.append(search);
        const upload = element("input");
        upload.type = "file";
        upload.accept = "image/jpeg,image/png,image/webp";
        upload.hidden = true;
        const picker = button("T\xECm b\u1EB1ng \u1EA3nh", () => upload.click(), "chip");
        const submit = element("button", "primary", "Xem g\u1EE3i \xFD");
        submit.type = "submit";
        const actions = group("C\xE1ch t\xECm");
        actions.append(picker, submit);
        const sample = element("div", "sample");
        const hint = element("p", "note", "So m\xE0u v\xE0 h\u1ECDa ti\u1EBFt ngay tr\xEAn m\xE1y. \u1EA2nh b\u1EA1n ch\u1ECDn \u0111\u01B0\u1EE3c gi\u1EEF ri\xEAng.");
        const panel = element("div", "panel");
        panel.setAttribute("aria-live", "polite");
        form.append(label, sample, actions, hint, upload);
        widget.append(form, panel);
        container.replaceChildren(widget);
        const cache = /* @__PURE__ */ new Map();
        let selected = null;
        let task;
        const stop = () => task?.abort();
        function clearPhoto() {
          stop();
          selected = null;
          sample.replaceChildren();
          picker.textContent = "T\xECm b\u1EB1ng \u1EA3nh";
          hint.hidden = false;
        }
        function restart() {
          clearPhoto();
          guide(panel, search, products, run);
        }
        function editing() {
          stop();
          panel.replaceChildren(button("Ch\u1ECDn t\u1EEBng b\u01B0\u1EDBc", restart, "text"));
        }
        async function run() {
          stop();
          const query = search.value.trim();
          if (!query && !selected) return restart();
          if (!selected) return render(panel, options, query, recommend(products, query), restart);
          task = new AbortController();
          const { signal } = task;
          const active = () => !signal.aborted && widget.isConnected;
          const progress = element("p", "note", "\u0110ang \u0111\u1ECDc \u1EA3nh\u2026");
          panel.replaceChildren(progress);
          const src = URL.createObjectURL(selected);
          try {
            const canvas = element("canvas");
            const pixels = await readImage(src, signal, canvas);
            if (!active()) return;
            sample.replaceChildren(canvas, button("B\u1ECF \u1EA3nh", () => {
              clearPhoto();
              run();
            }, "text"));
            const criteria = parseQuery(query, products);
            const candidates = products.map((p) => matchProduct(p, criteria, true)).filter((p) => p?.thumb);
            const distances = await compareImages({
              sample: pixels,
              candidates,
              imageUrl: options.imageUrl,
              active,
              signal,
              cache,
              progress: (count) => {
                progress.textContent = "\u0110\xE3 so " + count + "/" + candidates.length + " \u1EA3nh b\xECa\u2026";
              }
            });
            if (!active()) return;
            const note = distances.size ? "\u0110\xE3 so " + distances.size + " \u1EA3nh b\xECa. N\u1EC1n v\xE0 \xE1nh s\xE1ng c\xF3 th\u1EC3 l\xE0m l\u1EC7ch k\u1EBFt qu\u1EA3." : candidates.length ? "Ch\u01B0a t\u1EA3i \u0111\u01B0\u1EE3c \u1EA3nh b\xECa. B\u1EA1n th\u1EED l\u1EA1i khi c\xF3 m\u1EA1ng nh\xE9." : "";
            render(panel, options, query, recommend(products, query, { distances }), restart, note);
          } catch {
            if (active()) {
              clearPhoto();
              panel.replaceChildren(element("p", "note", "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c \u1EA3nh. Ch\u1ECDn \u1EA3nh JPG, PNG ho\u1EB7c WebP kh\xE1c nh\xE9."));
            }
          } finally {
            URL.revokeObjectURL(src);
          }
        }
        upload.addEventListener("change", () => {
          const file = upload.files[0];
          upload.value = "";
          if (!file) return;
          clearPhoto();
          if (file.size > 10 * 1024 * 1024 || !/^image\/(?:jpeg|png|webp)$/.test(file.type)) {
            panel.replaceChildren(element("p", "note", "Ch\u1ECDn \u1EA3nh JPG, PNG ho\u1EB7c WebP t\u1ED1i \u0111a 10 MB."));
            return;
          }
          selected = file;
          picker.textContent = "\u0110\u1ED5i \u1EA3nh";
          hint.hidden = true;
          run();
        });
        search.addEventListener("input", editing);
        search.addEventListener("keydown", (event) => {
          if (!event.isComposing && event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            run();
          }
        });
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          run();
        });
        run();
        return stop;
      }
      if (typeof module2 === "object" && module2.exports) {
        module2.exports = { budgetOf, parseQuery, recommend, signature, distance };
      } else {
        root.LCAdvisor = { mount };
      }
    })(globalThis);
  }
});

// showroom/signals.js
var require_signals = __commonJS({
  "showroom/signals.js"(exports2, module2) {
    "use strict";
    var { createHash } = require("node:crypto");
    var { recommend } = require_advisor();
    var { fold } = require_catalog_tools();
    var { HttpError } = require_validation();
    var retention = 90 * 864e5;
    var priceDrop = 0;
    var release = 1;
    var withinBudget = 2;
    var text = (value) => typeof value === "string" ? value.slice(0, 160) : "";
    var positive = (value) => Number.isFinite(value) && value > 0 ? value : null;
    function listing(p) {
      const item = {
        code: p.code,
        status: "ban",
        name: text(p.name),
        type: text(p.type),
        brand: text(p.brand),
        displayPrice: Number.isSafeInteger(p.displayPrice) ? positive(p.displayPrice) : null,
        material: text(p.material),
        full: p.full === true,
        joint: text(p.joint),
        jointVerified: p.jointVerified === true,
        condition: positive(p.condition),
        tipMm: positive(p.tipMm),
        profile: { weightG: positive(p.profile?.weightG), shaftG: positive(p.profile?.shaftG), buttG: positive(p.profile?.buttG) }
      };
      if (typeof p.unitKey === "string" && /^[a-f0-9]{32}$/.test(p.unitKey)) {
        item.unitKey = p.unitKey;
        item.identity = p.unitKey;
        return item;
      }
      const photos = Array.isArray(p.photos) ? p.photos.map((f) => text(f?.src || f?.thumb)).sort() : [];
      const identity = JSON.stringify([item.name, item.type, item.brand, photos]);
      item.identity = createHash("sha256").update(identity).digest("hex");
      return item;
    }
    var Signals = class {
      constructor(db) {
        this.db = db;
        db.exec(`
      CREATE TABLE IF NOT EXISTS currentListings (
        code TEXT PRIMARY KEY, identity TEXT NOT NULL, firstSeen INTEGER NOT NULL, price INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS webPrices (
        code TEXT NOT NULL REFERENCES currentListings(code) ON DELETE CASCADE,
        at INTEGER NOT NULL, price INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS webPricesByCode ON webPrices(code, at DESC);
      CREATE TABLE IF NOT EXISTS huntReferences (
        request TEXT PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
        query TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS alertTargets (
        request TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        code TEXT NOT NULL REFERENCES currentListings(code) ON DELETE CASCADE,
        initialPrice INTEGER, waiting INTEGER NOT NULL, PRIMARY KEY(request, code)
      ) STRICT;
    `);
      }
      // Chạy bên trong transaction đọc catalog, kể cả khi hai tiến trình dùng chung SQLite.
      observe(available, now) {
        const listings = this.db.prepare("SELECT code, identity, price FROM currentListings").all();
        const previous = new Map(listings.map((row) => [row.code, row]));
        const remove = this.db.prepare("DELETE FROM currentListings WHERE code=?");
        const insert = this.db.prepare("INSERT INTO currentListings VALUES (?,?,?,?)");
        const update = this.db.prepare("UPDATE currentListings SET price=? WHERE code=?");
        const record = this.db.prepare("INSERT INTO webPrices VALUES (?,?,?)");
        const trim = this.db.prepare(`DELETE FROM webPrices WHERE rowid IN
      (SELECT rowid FROM webPrices WHERE code=? ORDER BY at DESC, rowid DESC LIMIT -1 OFFSET 30)`);
        for (const { code, identity } of listings) {
          if (available.get(code)?.identity === identity) continue;
          remove.run(code);
          previous.delete(code);
        }
        for (const { code, identity, displayPrice } of available.values()) {
          const prior = previous.get(code);
          if (prior && prior.price === displayPrice) continue;
          if (!prior) insert.run(code, identity, now, displayPrice);
          else update.run(displayPrice, code);
          if (displayPrice) {
            record.run(code, now, displayPrice);
            trim.run(code);
          } else {
            this.db.prepare("DELETE FROM webPrices WHERE code=?").run(code);
            this.db.prepare("UPDATE alertTargets SET initialPrice=NULL WHERE code=?").run(code);
          }
        }
      }
      purge(now) {
        this.db.prepare("DELETE FROM webPrices WHERE at<?").run(now - retention);
      }
      history(code, available, now) {
        if (!available) throw new HttpError(503, "Kho \u0111ang c\u1EADp nh\u1EADt. H\xE3y th\u1EED l\u1EA1i sau \xEDt ph\xFAt.");
        if (!available.has(code)) return null;
        const points = this.db.prepare(`SELECT at, price FROM webPrices
      WHERE code=? AND at>=? ORDER BY at, rowid`).all(code, now - retention);
        return { points };
      }
      // Ghi lại đặc điểm công khai khi khách đặt tìm từ trang đã bán.
      // Sau đó mã có thể được gán cho cây khác hoặc rời catalog.
      rememberReference(id, data, references) {
        if (!references || !/\btuong tu\b/.test(fold(data.message))) return;
        const code = data.code || data.message.match(/#(K?\d{1,9})\b/i)?.[1]?.toUpperCase();
        const source = references.get(code);
        if (!source) return;
        const query = [source.type, source.brand, source.name].map(text).filter(Boolean).join(" ");
        if (query) this.db.prepare("INSERT INTO huntReferences VALUES (?,?)").run(id, query);
      }
      watch(id, data, available, held) {
        if (data.kind !== "alert") return;
        if (!available) throw new HttpError(503, "Kho \u0111ang c\u1EADp nh\u1EADt. H\xE3y th\u1EED \u0111\u0103ng k\xFD l\u1EA1i sau \xEDt ph\xFAt.");
        const codes = data.code ? [data.code] : Array.from(data.message.matchAll(/#(K?\d{1,9})\b/gi), (match) => match[1].toUpperCase());
        if (!codes.length) throw new HttpError(400, "Ch\u1ECDn \xEDt nh\u1EA5t m\u1ED9t m\xE3 \u0111\u1EC3 theo d\xF5i. Mu\u1ED1n t\xECm theo h\xE3ng ho\u1EB7c d\xF2ng c\u01A1, ch\u1ECDn Nh\u1EDD t\xECm c\u01A1.");
        const unique = new Set(codes);
        const expected = new Map(data.expectedTargets?.map((item) => [item.code, item]));
        if (data.expectedTargets && (unique.size !== expected.size || codes.some((code) => !expected.has(code)))) {
          throw new HttpError(400, "Danh s\xE1ch theo d\xF5i kh\xE1c c\xE1c m\xE3 \u0111\xE3 ch\u1ECDn. H\xE3y ki\u1EC3m tra l\u1EA1i.");
        }
        const insert = this.db.prepare("INSERT INTO alertTargets VALUES (?,?,?,?)");
        const message = fold(data.message);
        const wantsRelease = /\bgiu lai\b|\bhet giu\b/.test(message);
        const priceOnly = /\bgiam gia\b/.test(message) && !wantsRelease;
        for (const code of unique) {
          const p = available.get(code);
          if (!p) throw new HttpError(409, "M\xE3 #" + code + " \u0111\xE3 ng\u1EEBng b\xE1n. H\xE3y ch\u1ECDn l\u1EA1i s\u1EA3n ph\u1EA9m.");
          const target = expected.get(code);
          if (target && target.unitKey !== (p.unitKey || null)) {
            throw new HttpError(409, "M\xE3 #" + code + " \u0111\xE3 \u0111\u1ED5i c\xE2y. H\xE3y t\u1EA3i l\u1EA1i trang tr\u01B0\u1EDBc khi theo d\xF5i.");
          }
          if (target && target.displayPrice !== p.displayPrice) {
            throw new HttpError(409, "Gi\xE1 c\xE2y #" + code + " v\u1EEBa thay \u0111\u1ED5i. H\xE3y t\u1EA3i l\u1EA1i trang tr\u01B0\u1EDBc khi theo d\xF5i.");
          }
          const reserved = held.includes(code);
          if (wantsRelease && !reserved) {
            throw new HttpError(409, "M\xE3 #" + code + " \u0111\xE3 h\u1EBFt l\u01B0\u1EE3t gi\u1EEF. B\u1EA1n c\xF3 th\u1EC3 h\u1ECFi mua ngay.");
          }
          let mode = !priceOnly && reserved ? release : priceDrop;
          if (!p.displayPrice && mode === priceDrop) {
            if (priceOnly || !data.budget) {
              throw new HttpError(409, "M\xE3 #" + code + " ch\u01B0a c\xF3 gi\xE1 c\xF4ng khai \u0111\u1EC3 theo d\xF5i gi\u1EA3m gi\xE1.");
            }
            mode = withinBudget;
          }
          insert.run(id, code, wantsRelease ? null : p.displayPrice, mode);
        }
      }
      matches(row, available, held) {
        if (!available || !["new", "reviewing", "confirmed"].includes(row.status)) return [];
        const match = (item, reason) => {
          const result2 = { code: item.code, reason };
          if (item.unitKey) result2.unitKey = item.unitKey;
          return result2;
        };
        const eligible = (p) => p && !held.includes(p.code) && (!row.budget || p.displayPrice && p.displayPrice <= row.budget);
        if (row.kind === "alert") {
          const targets = this.db.prepare("SELECT code, initialPrice, waiting FROM alertTargets WHERE request=?").all(row.id);
          const matches = [];
          for (const { code, initialPrice, waiting } of targets) {
            const item = available.get(code);
            if (!eligible(item)) continue;
            if (item.displayPrice && item.displayPrice < initialPrice) matches.push(match(item, "Gi\xE1 \u0111\xE3 gi\u1EA3m so v\u1EDBi l\xFAc b\u1EA1n \u0111\u0103ng k\xFD."));
            else if (waiting === release) matches.push(match(item, "C\xE2y \u0111\xE3 h\u1EBFt l\u01B0\u1EE3t gi\u1EEF, hi\u1EC7n c\xF3 th\u1EC3 h\u1ECFi mua."));
            else if (waiting === withinBudget) matches.push(match(item, "C\xE2y \u0111\xE3 c\xF3 gi\xE1 c\xF4ng khai trong ng\xE2n s\xE1ch c\u1EE7a b\u1EA1n."));
          }
          return matches;
        }
        if (row.kind !== "hunt") return [];
        const fresh = this.db.prepare("SELECT code FROM currentListings WHERE firstSeen>? ORDER BY firstSeen DESC").all(row.createdAt);
        const candidates = fresh.map(({ code }) => available.get(code)).filter(eligible);
        if (!candidates.length) return [];
        const reference = this.db.prepare("SELECT query FROM huntReferences WHERE request=?").get(row.id);
        const query = reference ? reference.query + " " + row.message.replace(/#K?\d+\b/gi, "") : row.message.trim() || (row.code ? "#" + row.code : "");
        const result = recommend(candidates, query);
        return result.results.map(({ code }) => match(available.get(code), "M\u1EDBi c\xF3 trong kho, kh\u1EDBp ti\xEAu ch\xED t\xECm c\u01A1."));
      }
    };
    module2.exports = { listing, Signals };
  }
});

// core.js
var require_core = __commonJS({
  "core.js"(exports2, module2) {
    "use strict";
    function lower(s) {
      return String(s || "").normalize("NFKC").normalize("NFC").toLowerCase().replace(/[​-‏﻿]/g, "").replace(/[ \t ]+/g, " ").trim();
    }
    function strip(s) {
      return lower(s).replace(/đ/g, "d").normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC");
    }
    function accentRatio(s) {
      const letters = (String(s).match(new RegExp("\\p{L}", "gu")) || []).length || 1;
      const acc = (lower(s).normalize("NFD").match(/[̀-ͯ]/g) || []).length + (String(s).match(/[đĐ]/g) || []).length;
      return acc / letters;
    }
    var esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    function phraseRe(p) {
      const re = new RegExp("(?<![\\p{L}\\p{N}])" + esc(p).replace(/ /g, "\\s+") + "(?![\\p{L}\\p{N}])", "giu");
      re.key = String(p).toLowerCase().trim().split(/\s+/)[0] || "";
      return re;
    }
    var R = (label, w, list, off) => list.map((p) => ({ label, w, p, off }));
    var RULE_DEFS = [
      // ===== OFF: giải đấu (tác giả sẽ vào black list) =====
      ...R("OFF", 9, [
        "gi\u1EA3i \u0111\u1EA5u",
        "gi\u1EA3i 9 bi",
        "gi\u1EA3i 9bi",
        "gi\u1EA3i 9 ball",
        "gi\u1EA3i 8 bi",
        "gi\u1EA3i 10 bi",
        "gi\u1EA3i open",
        "gi\u1EA3i pool",
        "gi\u1EA3i carom",
        "gi\u1EA3i libre",
        "gi\u1EA3i \u0111\u01A1n",
        "gi\u1EA3i \u0111\xF4i",
        "gi\u1EA3i bida",
        "gi\u1EA3i bi-a",
        "gi\u1EA3i billiards",
        "\u0111\u0103ng k\xED gi\u1EA3i",
        "\u0111\u0103ng k\xFD gi\u1EA3i",
        "c\u01A1 c\u1EA5u gi\u1EA3i th\u01B0\u1EDFng",
        "c\u01A1 c\u1EA5u gi\u1EA3i",
        "l\u1EC7 ph\xED",
        "rank i-k",
        "rank i",
        "i-k",
        "gi\u1EA3i i",
        "gi\u1EA3i 9 b\u1ECB",
        "v\u0111v",
        "ch\u01B0a c\xF3 th\xE0nh t\xEDch",
        "ti\u1EBFp nh\u1EADn \u0111ki",
        "ti\u1EBFp nh\u1EADn \u0111\u0103ng k\xFD",
        "free slot",
        "c\xF2n slot",
        "slot cu\u1ED1i",
        "sl cu\u1ED1i",
        "ch\u1ED1t danh s\xE1ch",
        "chia b\u1EA3ng",
        "rank h",
        "h\u1EA1ng hi",
        "h\u1EA1ng h",
        "h-i-k",
        "h-i",
        "hik",
        "x\u1EBFp cao",
        "b\xF9 1 tri\u1EC7u",
        "gi\u1EA3i \u0111\u1EA5u s\u1EAFp t\u1EDBi"
      ], "giai"),
      // từ hay đi kèm giải đấu nhưng cũng gặp trong bài bán ("dành cho cơ thủ") → nhẹ, phải có thêm từ khác mới thành OFF
      ...R("OFF", 3, ["c\u01A1 th\u1EE7", "gi\u1EA3i th\u01B0\u1EDFng", "v\xF4 \u0111\u1ECBch"], "giai"),
      // ===== OFF: bàn, phòng, khoá học, thảm =====
      ...R("OFF", 9, [
        "b\xE0n bida",
        "b\xE0n bi-a",
        "b\xE0n billiards",
        "b\xE0n billiard",
        "b\xE0n pool",
        "b\xE0n l\u1ED7",
        "b\xE0n carom",
        "b\xE0n aplus",
        "b\xE0n tonado",
        "b\xE0n dimon",
        "m\u1EABu b\xE0n",
        "g\xF3c b\xE0n",
        "thay n\u1EC9",
        "n\u1EC9",
        "th\u1EA3m",
        "cho thu\xEA",
        "kho\xE1 h\u1ECDc",
        "kh\xF3a h\u1ECDc",
        "h\u1ECDc ph\xED",
        "l\u1EDBp h\u1ECDc",
        "\u0111\xE8n b\xE0n",
        "\u0111\xE8n s\u1ED1",
        "b\u1EA3ng t\u1EC9 s\u1ED1",
        "b\u1EA3ng t\u1EF7 s\u1ED1",
        "gi\xE1 \u0111\u1EC3 c\u01A1",
        "n\u1EAFn c\u01A1",
        "b\u1ED9 n\u1EAFn",
        "m\xE1y \u0111\xE1nh bi",
        "l\xF3t m\xE1y"
      ], "ban"),
      // ===== OFF: cơ / ngọn giá rẻ cho câu lạc bộ =====
      ...R("OFF", 9, [
        "cho clb",
        "c\u01A1 clb",
        "thay c\u01A1 cho clb",
        "c\xE2u l\u1EA1c b\u1ED9",
        "ch\u1EE7 clb",
        "ae clb",
        "c\xE1c clb",
        "ph\u1EE5c v\u1EE5 kh\xE1ch",
        "s\u1EC9 l\u1EBB",
        "gi\xE1 s\u1EC9",
        "ng\u1ECDc m\u1EF9",
        "diamond",
        "diamon",
        "adam ii",
        "ng\u1ECDn adam",
        "c\u01A1 l\u1EBFt",
        "\u0111\u1EA7u l\u1EBFt"
      ], "clb"),
      // ===== OFF: phụ kiện lẻ (chỉ tính OFF khi không nhắc tới gậy/ngọn/chuôi – xử lý ở dưới) =====
      ...R("OFF", 7, [
        "r\u1ECD",
        "l\u01A1",
        "b\xF3ng",
        "bi s\u1ED1",
        "g\u0103ng",
        "g\u0103ng tay",
        "g\u0103ng l\u01A1",
        "\u0111\u1EC7m",
        "b\u1ECBt ren",
        "con l\u0103n",
        "k\u1EB9p l\u01A1",
        "h\u1ED9p l\u01A1",
        "h\u1ED9p t\u1EA9y",
        "t\u1EA9y f1",
        "\u0111\u1EA7u t\u1EA9y",
        "t\u1EA9y kamui",
        "ph\xEDp",
        "n\u1ED1i",
        "ch\xE2n bao"
      ], "phukien"),
      ...R("OFF", 9, [
        "t\xECm b\xE0n",
        "c\u1EA7n b\xE0n",
        "mua b\xE0n",
        "1 b\xE0n",
        "m\u1ED9t b\xE0n",
        "b\xE0n pass",
        "b\xE0n l\u01B0\u1EDBt",
        "b\xE0n h\xE3ng",
        "b\xE0n t\u1EADp",
        "b\xE0n \u0111\u1EC3 t\u1EADp",
        "bao l\u1EAFp \u0111\u1EB7t",
        "l\u1EAFp \u0111\u1EB7t",
        "m\u1EDF clb",
        "m\u1EDF qu\xE1n",
        "ki\u1EBFm b\xE0n",
        "t\xECm mua b\xE0n",
        "sang clb",
        "sang qu\xE1n",
        "sang nh\u01B0\u1EE3ng",
        "gi\xE1 thu\xEA",
        "m\u1EB7t b\u1EB1ng",
        "thu\xEA mb",
        "m\xE1y l\u1EA1nh",
        "clb bida",
        "clb bi-a",
        "qu\xE1n bida",
        "qu\xE1n bi-a"
      ], "ban"),
      // ===== OFF: dịch vụ (đổi ren, thay tay da, spa…) =====
      ...R("OFF", 9, [
        "\u0111\u1ED5i ren",
        "thay ren",
        "chuy\u1EC3n ren",
        "thay tay da",
        "qu\u1EA5n tay",
        "qu\u1EA5n l\u1EA1i tay",
        "t\xECm ch\u1ED7",
        "ki\u1EBFm ch\u1ED7",
        "spa chu\xF4i",
        "nh\u1EADn spa",
        "d\u1ECBch v\u1EE5",
        "s\u1EEDa g\u1EADy",
        "s\u1EEDa c\u01A1",
        "n\u1EAFn ng\u1ECDn",
        "s\u01A1n l\u1EA1i",
        "thay t\u1EA9y",
        "thay ph\xEDp",
        "m\xE1y s\u1EEDa c\u01A1",
        "s\u1EEDa ch\u1EEFa g\u1EADy"
      ], "dichvu"),
      // ===== OFF: đồ câu cá, đồ không liên quan =====
      ...R("OFF", 9, ["c\u1EA7n c\xE2u", "\u0111\u1ED3 c\xE2u", "c\u1EA7n spin", "m\xE1y c\xE2u", "c\xE2u c\xE1", "c\u01B0\u1EDBc c\xE2u"], "khac"),
      // ===== OFF: spam / lạc đề =====
      ...R("OFF", 9, [
        "hoa h\u1ED3ng",
        "l\xE0m nhi\u1EC7m v\u1EE5",
        "ch\xE0o m\u1EEBng c\xE1c th\xE0nh vi\xEAn",
        "ch\xE0o m\u1EEBng th\xE0nh vi\xEAn",
        "cafe s\xE1ng",
        "c\xE0 ph\xEA s\xE1ng",
        "cho thu\xEA ph\xF2ng",
        "ki\u1EBFm ti\u1EC1n",
        "vi\u1EC7c l\xE0m",
        "tuy\u1EC3n d\u1EE5ng",
        "\u0111\u1ED1i t\xE1c",
        "b2b",
        "h\u1EE3p t\xE1c kinh doanh",
        "tuy\u1EC3n nh\xE2n vi\xEAn",
        "tuy\u1EC3n ctv"
      ], "spam"),
      // ===== SKIP: shop đi thu mua số lượng =====
      ...R("SKIP", 9, [
        "chuy\xEAn thu mua",
        "nh\u1EADn thu mua",
        "thu mua g\u1EADy",
        "thu mua c\u01A1",
        "thu c\u0169 \u0111\u1ED5i m\u1EDBi",
        "c\u1EA7n thu mua",
        "c\u1EA7n thu th\xEAm",
        "c\u1EA7n gom th\xEAm",
        "gom th\xEAm",
        "thu g\u1EADy",
        "thu s\u1ED1 l\u01B0\u1EE3ng",
        "s\u1ED1 l\u01B0\u1EE3ng v\xF4 h\u1EA1n",
        "thu mua b\xE1n",
        "b\xEAn em c\u1EA7n thu",
        "em c\u1EA7n thu",
        "e c\u1EA7n thu",
        "c\u1EA7n thu g\u1EADy",
        "qua t\u1EADn n\u01A1i thu",
        "thu gi\xE1 h\u1EE3p l\xED",
        "thu gi\xE1 h\u1EE3p l\xFD",
        "ngu\u1ED3n s\u1EC9",
        "t\xECm ngu\u1ED3n",
        "l\u1EA5y s\u1EC9",
        "nh\u1EADp s\u1EC9",
        "s\u1ED1 l\u01B0\u1EE3ng l\u1EDBn",
        "sll",
        "\u0111\u01A1n v\u1ECB n\xE0o c\xF3",
        "nh\u1EADp h\u1EBFt"
      ]),
      // ===== Che lại (không tính) =====
      ...R("NEU", 0, [
        "mua b\xE1n",
        "mua - b\xE1n",
        "mua \xB7 b\xE1n",
        "mua/b\xE1n",
        "mua & b\xE1n",
        "mua v\xE0 b\xE1n",
        "c\xE1c b\u1EA1n",
        "b\u1EA1n n\xE0o",
        "t\u1EA7m gi\xE1",
        "t\u1EA7m trung",
        "bao check",
        "bao test",
        "bao zin",
        "bao real",
        "bao ship",
        "bao \u0111\u1ED5i tr\u1EA3",
        "thanks ad",
        "c\u1EA3m \u01A1n ad",
        "xin ph\xE9p admin",
        "xin ph\xE9p ad",
        "mong ad duy\u1EC7t",
        "ad duy\u1EC7t",
        "v\xF4 \u0111\u1ECBch t\u1EA7m gi\xE1",
        "mua v\u1EC1",
        "mua v\u1EC1 ch\u1EC9 vi\u1EC7c",
        "gi\xE1 mua",
        "m\u1EDBi mua",
        "ae mua",
        "anh em mua",
        "t\u1EF1 mua",
        "mua s\u1EAFm",
        "ng\u01B0\u1EDDi mua",
        "kh\xE1ch mua",
        // tả tình trạng gậy, không phải đi tìm dịch vụ
        "\u0111\xE3 thay t\u1EA9y",
        "v\u1EEBa thay t\u1EA9y",
        "m\u1EDBi thay t\u1EA9y",
        "\u0111\xE3 thay ren",
        "v\u1EEBa thay ren",
        "m\u1EDBi thay ren",
        "\u0111\xE3 thay ph\xEDp",
        "v\u1EEBa thay ph\xEDp",
        "m\u1EDBi thay ph\xEDp",
        "\u0111\xE3 thay tay da",
        "m\u1EDBi thay tay da",
        "\u0111\xE3 \u0111\u1ED5i ren",
        "\u0111\xE3 chuy\u1EC3n ren",
        "\u0111\xE3 l\xEAn t\u1EA9y",
        "m\u1EDBi l\xEAn t\u1EA9y",
        "v\u1EEBa l\xEAn t\u1EA9y"
      ]),
      // ===== NGƯỜI BÁN gọi khách (phải dài hơn các cụm MUA bên dưới) =====
      ...R("BAN", 6, [
        "ae n\xE0o t\xECm",
        "anh em n\xE0o t\xECm",
        "b\xE1c n\xE0o t\xECm",
        "ai \u0111ang t\xECm",
        "ae n\xE0o \u0111ang t\xECm",
        "anh em n\xE0o \u0111ang t\xECm",
        "ae \u0111ang t\xECm",
        "anh em \u0111ang t\xECm",
        "ae n\xE0o c\u1EA7n",
        "anh em n\xE0o c\u1EA7n",
        "b\xE1c n\xE0o c\u1EA7n",
        "ai c\u1EA7n",
        "ae c\u1EA7n",
        "anh em c\u1EA7n",
        "cho ae n\xE0o c\u1EA7n",
        "ae c\xF3 nhu c\u1EA7u",
        "ai c\xF3 nhu c\u1EA7u",
        "c\xF3 nhu c\u1EA7u",
        "ae n\xE0o c\xF3 nhu c\u1EA7u",
        "t\xECm em nha",
        "t\xECm em",
        "c\u1EA7n t\xECm ch\u1EE7",
        "t\xECm ch\u1EE7",
        "c\u1EA7n ng\u1ECDn n\xE0o",
        "c\u1EA7n m\xE3 n\xE0o",
        "\u01B0ng m\xE3 n\xE0o",
        "\u01B0ng em n\xE0o",
        "\u01B0ng b\u1ED9 n\xE0o",
        "ae \u01B0ng",
        "anh em \u01B0ng",
        "h\u1EE9ng th\xFA",
        "nh\xE3 h\u1EE9ng",
        "k\u1EBFt n\u1ED1i \u0111i",
        "ae k\u1EBFt n\u1ED1i",
        "ae n\xE0o c\xF2n t\xECm",
        "anh em n\xE0o c\xF2n t\xECm",
        "c\xF2n t\xECm",
        "th\xEC \u0111\xE2y ae",
        "th\xEC \u0111\xE2y anh em",
        "\u0111\xE2y ae",
        "\u0111\xE2y anh em",
        "t\xECm m\u1ED9t ng\u01B0\u1EDDi",
        "t\xECm ng\u01B0\u1EDDi",
        "em c\u1EA7n ra",
        "e c\u1EA7n ra",
        "em c\u1EA7n bay",
        "e c\u1EA7n bay",
        "em c\u1EA7n b\xE1n",
        "e c\u1EA7n b\xE1n",
        "em c\u1EA7n pass",
        "em c\u1EA7n thanh l\xED",
        "em c\u1EA7n thanh l\xFD",
        "em c\u1EA7n x\u1EA3",
        "m\xECnh c\u1EA7n b\xE1n",
        "m\xECnh c\u1EA7n pass",
        "m\xECnh c\u1EA7n bay",
        "m\xECnh c\u1EA7n ra",
        "c\u1EA7n nh\u01B0\u1EE3ng",
        "em c\u1EA7n nh\u01B0\u1EE3ng",
        "em c\u1EA7n sang",
        "t\xECm ch\u1EE7 m\u1EDBi",
        "l\xEAn \u0111\u01B0\u1EDDng t\xECm ch\u1EE7",
        "l\xEAn \u0111\u01B0\u1EDDng",
        "tr\u1EA3 gi\xE1 l\xE0 mua",
        "gi\xE1 ib",
        "gi\xE1 inbox",
        "gi\xE1 li\xEAn h\u1EC7",
        "gi\xE1 ni\xEAm y\u1EBFt",
        "c\xF3 l\u1EBB",
        "ai tr\u1EA3",
        "thi\u1EC7n ch\xED",
        "t\xECnh tr\u1EA1ng kho\u1EA3ng",
        "cho ae t\u1EADp",
        "cho anh em t\u1EADp"
      ]),
      // ===== MUA =====
      ...R("MUA", 6, [
        "c\u1EA7n t\xECm",
        "c\u1EA7n mua",
        "t\xECm mua",
        "mu\u1ED1n mua",
        "\u0111ang t\xECm mua",
        "ai c\xF3",
        "ai c\xF2n",
        "ai pass",
        "ai b\xE1n",
        "ai \u0111\u1EC3 l\u1EA1i",
        "ai nh\u01B0\u1EE3ng",
        "c\xF3 ai b\xE1n",
        "c\xF3 ai pass",
        "ae n\xE0o c\xF3",
        "anh em n\xE0o c\xF3",
        "b\xE1c n\xE0o c\xF3",
        "ae n\xE0o pass",
        "anh em n\xE0o pass",
        "quay \u0111\u1EA7u t\xECm",
        "c\u1EA7n ki\u1EBFm",
        "\u0111ang t\xECm",
        "t\xECm ki\u1EBFm chu\xF4i",
        "t\xECm ki\u1EBFm ng\u1ECDn",
        "c\u1EA7n 1 c\xE2y",
        "c\u1EA7n 1 ng\u1ECDn",
        "c\u1EA7n 1 chu\xF4i",
        "c\u1EA7n m\u1ED9t",
        "c\u1EA7n 1 em",
        "c\u1EA7n \xF4m",
        "\xF4m th\xEAm",
        "ae c\xF3 h\xE0ng",
        "ai c\xF3 h\xE0ng",
        "b\xE1c n\xE0o c\xF3 h\xE0ng",
        "anh em c\xF3 h\xE0ng",
        "cmt h\xECnh",
        "cmt gi\xE1",
        "b\xE1o gi\xE1 e",
        "b\xE1o gi\xE1 em",
        "qu\u0103ng \u1EA3nh",
        "g\u1EEDi \u1EA3nh cmt",
        "em t\xECm",
        "e t\xECm",
        "m\xECnh t\xECm",
        "mk t\xECm"
      ]),
      ...R("MUA", 3, ["t\xECm", "ki\u1EBFm", "s\u0103n", "h\u1ED1t"]),
      ...R("MUA", 2, ["em c\u1EA7n", "e c\u1EA7n", "m\xECnh c\u1EA7n", "mk c\u1EA7n"]),
      // ===== BÁN =====
      ...R("BAN", 6, [
        "c\u1EA7n pass",
        "c\u1EA7n b\xE1n",
        "b\xE1n",
        "pass",
        "thanh l\xFD",
        "thanh l\xED",
        "ra \u0111i",
        "c\u1EA7n ra \u0111i",
        "c\u1EA7n bay",
        "bay",
        "x\u1EA3",
        "x\u1EA3 h\xE0ng",
        "x\u1EA3 n\u1ED1t",
        "nh\u01B0\u1EE3ng l\u1EA1i",
        "nh\u01B0\u1EE3ng",
        "\u0111\u1EC3 l\u1EA1i",
        "d\u01B0",
        "c\xF3 d\u01B0",
        "s\u1EB5n",
        "s\u1EB5n h\xE0ng",
        "l\xEAn h\xE0ng",
        "l\xEAn \xEDt h\xE0ng",
        "l\xEAn t\u1EA1m",
        "v\u1EC1 h\xE0ng",
        "h\xE0ng v\u1EC1",
        "m\u1EDBi v\u1EC1",
        "v\u1EC1 \u0111\u01B0\u1EE3c",
        "v\u1EC1 \u0111c",
        "sale",
        "fix",
        "l\u1EBB chu\xF4i",
        "l\u1EBB ng\u1ECDn",
        "sang t\xEAn",
        "c\u1EA7n ra",
        "v\u1EE1 m\xE2m",
        "b\xE1n b\u1EDBt",
        "\u0111\u1EA9y",
        "hi sinh",
        "chan",
        "m\xFAc",
        "nh\u1EB7t",
        "ae nh\u1EB7t",
        "m\u1EDDi ae",
        "m\u1EDDi anh em",
        "c\xF2n s\xF3t",
        "x\xF3t",
        "c\xF2n v\xE0i",
        "c\xF2n \xEDt",
        "t\u1ED3n kho",
        "c\u1EA7n ti\u1EC1n",
        "g\u1EA3"
      ]),
      ...R("BAN", 3, [
        "qtam",
        "quan t\xE2m",
        "tham kh\u1EA3o",
        "cho ae",
        "cho anh em",
        "li\xEAn h\u1EC7 em",
        "lh em",
        "nh\u1EAFn em",
        "ib em",
        "inbox em",
        "ib e",
        "ib m\xECnh",
        "gi\xE1 t\u1ED1t",
        "gi\xE1 \u0111\u1EB9p",
        "gi\xE1 y\xEAu th\u01B0\u01A1ng",
        "t\u1EB7ng k\xE8m",
        "free ship",
        "ship cod",
        "b\u1EA3o h\xE0nh"
      ]),
      // ===== HỎI ĐÁP =====
      ...R("HOI_DAP", 6, [
        "n\xEAn mua",
        "n\xEAn ch\u1ECDn",
        "n\xEAn l\u1EA5y",
        "n\xEAn d\xF9ng",
        "c\xF3 n\xEAn",
        "so s\xE1nh",
        "hay h\u01A1n",
        "xin \xFD ki\u1EBFn",
        "cho em h\u1ECFi",
        "cho m\xECnh h\u1ECFi",
        "cho h\u1ECFi",
        "ph\xE2n bi\u1EC7t",
        "th\u1EADt hay gi\u1EA3",
        "real hay fake",
        "check gi\xFAp",
        "check h\u1ED9",
        "\u0111\u1ECBnh gi\xE1 gi\xFAp",
        "\u0111i \u0111\u01B0\u1EE3c gi\xE1",
        "\u0111i \u0111c gi\xE1",
        "\u0111\u01B0\u1EE3c bao nhi\xEAu",
        "\u0111c bao nhi\xEAu",
        "thu \u0111\u01B0\u1EE3c bao nhi\xEAu",
        "thu \u0111\u01B0\u1EE3c bnh",
        "c\xF3 shop n\xE0o",
        "shop n\xE0o",
        "\u0111\u1ECBa ch\u1EC9",
        "c\xE1i n\xE0o",
        "oke h\u01A1n",
        "ok h\u01A1n",
        "\u1EDF \u0111\xE2u",
        "mua \u1EDF \u0111\xE2u",
        "gi\xE1 bao nhi\xEAu",
        "bnh",
        "ch\u01A1i g\xEC",
        "ng\u1ECDn g\xEC",
        "g\xEC ok",
        "t\u01B0 v\u1EA5n gi\xFAp",
        "gi\xFAp em v\u1EDBi",
        "c\xF3 \u0111\u01B0\u1EE3c"
      ]),
      // ===== TRAO ĐỔI → KHÁC =====
      ...R("KHAC", 5, ["trade", "giao l\u01B0u sang", "giao l\u01B0u qua", "gl b\xF9 tr\u1EEB", "gl qua", "\u0111\u1ED5i b\xF9", "nh\u1EADn \u0111\u1ED5i", "c\u1EA7n \u0111\u1ED5i", "mu\u1ED1n \u0111\u1ED5i", "\u0111\u1ED5i sang"])
    ];
    var SAFE_SINGLE_NOACCENT = /* @__PURE__ */ new Set(["pass", "sale", "fix", "trade", "qtam", "review", "tim", "kiem"]);
    function buildRules(noAccent) {
      const list = [];
      for (const d of RULE_DEFS) {
        const q = noAccent ? strip(d.p) : d.p;
        if (noAccent && !q.includes(" ") && !SAFE_SINGLE_NOACCENT.has(q)) continue;
        if (noAccent && /bàn|lẻ/.test(d.p)) continue;
        list.push({ ...d, q, re: phraseRe(q), key: String(q).toLowerCase().split(/\s+/)[0] });
      }
      return list.sort((a, b) => b.q.length - a.q.length);
    }
    var RULES_ACC = buildRules(false);
    var RULES_NOACC = buildRules(true);
    var RAW_RULES = RULE_DEFS;
    var BUDGET_RE = /((tầm|khoảng|dưới|tc|tài chính|tchinh|ngân sách|budget|tam|khoang|duoi|ngan sach)\s*\d)|(\d\s*(tr|m|k|củ|cu|triệu|trieu)?\d*\s*(đổ lại|trở xuống|đổ xuống|quay đầu|do lai|tro xuong|quay dau))|(\d[\d,.]*\s*(củ|cu)\b)/i;
    var SPEC_LINE_RE = /^\s*[•➤\-+*✅🔹▪️◾●>]*\s*(hãng|hang|size|ren|phíp|phip|tẩy|tay|tip|ferrule|đầu|khớp|joint|tình trạng|tinh trang|tt\s*:|độ mới|cân nặng|trọng lượng|nặng|đường kính|chiều dài|taper|ngọn|chuôi|giá)\b/gim;
    var SOLD_RE = /(đã bán|đã pass|đã ra đi|đã chốt|sold|đã có chủ|da ban|da pass)/i;
    var CUE_WORD_RE = /(ngọn|chuôi|gậy|phá|nhảy|(?<![\p{L}])cơ(?![\p{L}])|cây|combo|full bộ|(?<![\p{L}])ngon(?![\p{L}])|chuoi|(?<![\p{L}])gay(?![\p{L}]))/iu;
    var SELL_SIGNALS = [
      /(^|\n)\s*[•➤\-+*]*\s*(tình trạng|tinh trang|tt)\s*:/i,
      /(^|\n)\s*[•➤\-+*💰]*\s*giá\s*[:：]/i,
      /\d\s*(m|tr|đ)\s*x+\b|\b\d+\s*trx\b|\bmx\b|\d\s*đ\s*\d/i,
      /\b(gdtt|giao dịch trực tiếp|ship cod|cod|ship toàn quốc|ship tq|shipcode)\b/i,
      /\b(lướt|siêu lướt|99%|98%|95%|keng|like new|likenew|như mới|new)\b/i,
      /(\b0\d{2,3}[.\s]?\d{3}[.\s]?\d{3,4}\b|\blh\b|\bzalo\b|\bzl\b|hotline)/i,
      /\b(check real|bao check|bao test|full ppf|còn sổ|full box|fullbox|full hộp)\b/i,
      /(tình trạng|tinh trang|tt)\s*(khoảng|tầm|khoang|tam)?\s*:?\s*\d{2}\s*%/i,
      /gi[aá]\s*[:：]?\s*(ib+|inbox|ibox|liên hệ|lh)\b/i
    ];
    var PRICE_TAG_RE = /gi[aá]\s*[:：]?\s*\d[\d.,]*\s*(củ|cu|tr|m|k|triệu|trieu)?\s*\d*/gi;
    var BULK_RE = /\b\d{2,3}\s*-\s*\d{2,3}\s*(cái|set|cây|bộ|cay|bo|cai)\b/i;
    function classify(message, images = 0, prod = null) {
      const text = lower(message);
      const noAcc = accentRatio(message) < 0.03;
      const src = noAcc ? strip(message) : text;
      const head = src.slice(0, 260);
      const rules = noAcc ? RULES_NOACC : RULES_ACC;
      const score = { MUA: 0, BAN: 0, HOI_DAP: 0, KHAC: 0, OFF: 0, SKIP: 0 };
      const offWhy = {};
      const evidence = [];
      const taken = [];
      const zOff = src.slice(0, 600).toLowerCase(), zHead = head.toLowerCase();
      for (const r of rules) {
        if (r.key && !(r.label === "OFF" ? zOff : zHead).includes(r.key)) continue;
        r.re.lastIndex = 0;
        let m;
        const zone = r.label === "OFF" ? src.slice(0, 600) : head;
        while (m = r.re.exec(zone)) {
          const s = m.index, e = s + m[0].length;
          if (taken.some(([a, b]) => s < b && e > a)) continue;
          taken.push([s, e]);
          if (r.label === "NEU") continue;
          const w = r.w * (s <= 40 ? 1.5 : s <= 120 ? 1 : 0.6);
          if (r.off === "dichvu" && s > 120) continue;
          score[r.label] += w;
          if (r.off) offWhy[r.off] = (offWhy[r.off] || 0) + w;
          if (evidence.length < 8) evidence.push(m[0]);
        }
      }
      const price = extractPrice(message);
      const hasPrice = price.value !== null || !!price.raw;
      const budget = BUDGET_RE.test(src.replace(PRICE_TAG_RE, " "));
      const specLines = (String(message).match(SPEC_LINE_RE) || []).length;
      const endsQ = /\?\s*$/.test(String(message).trim()) || String(message).length < 160 && /\?/.test(message);
      const sold = SOLD_RE.test(src);
      const sellSig = SELL_SIGNALS.reduce((n, re) => n + (re.test(message) ? 1 : 0), 0);
      const hasCue = CUE_WORD_RE.test(src) || !!(prod && (prod.brand && !prod.accBrand && prod.type !== "Ph\u1EE5 ki\u1EC7n" || prod.type && prod.type !== "Ph\u1EE5 ki\u1EC7n"));
      score.BAN += sellSig * 1.2 + (images >= 3 ? 1.5 : images >= 1 ? 0.5 : 0) + (specLines >= 2 ? 2 : 0) + (hasPrice && !budget ? 1.5 : 0);
      if (budget) score.MUA += 5;
      if (images === 0) score.MUA += 1;
      if (endsQ) score.HOI_DAP += 2;
      if (hasCue && prod && prod.brand && hasPrice && !budget) score.BAN += 2;
      if (offWhy.phukien && hasCue) {
        score.OFF -= offWhy.phukien;
        delete offWhy.phukien;
      }
      const bareBuy = /^\s*(cần tìm|tìm|kiếm|săn|e cần tìm|em cần tìm|can tim|tim|kiem)\b/i.test(src) || /^\s*mua\s+(?!sắm|sách|sam|sach)/i.test(src);
      const meBuy = !bareBuy && hasCue && /^\s*(mình|minh|em|e|tôi|toi|t|anh|a|ae|tui)\s+(đang\s+|dang\s+|cần\s+|can\s+|muốn\s+|muon\s+)?(tìm|kiếm|săn|tim|kiem|san)\b/i.test(src);
      if (bareBuy || meBuy) score.MUA += 4;
      if ((meBuy || /^\s*(cần tìm|tìm|kiếm|săn|e cần tìm|em cần tìm|can tim|tim|kiem)\b/i.test(src)) && hasCue && !/(?<![\p{L}])(chủ nhân|chu nhan|giá \d|gia \d)/iu.test(src.slice(0, 200)) && !/(?<![\p{L}])(pass|bán|ban|thanh lý|thanh lí|thanh ly|cần ra|can ra|ra đi|bay|nhượng|để lại|de lai|sang lại)(?![\p{L}])/iu.test(src.slice(0, 200))) score.MUA += 8;
      if (hasCue && /(?<![\p{L}])có\s+(?:[^.?!\n]{1,40}?)\s+nào\s+(k|ko|không|hok|hông)(?![\p{L}])/iu.test(src.slice(0, 160)) && !/(?<![\p{L}])(pass|bán|thanh lý|thanh lí|đổi|doi|trade|giao lưu|gl)(?![\p{L}])/iu.test(src.slice(0, 160))) score.MUA += 4;
      if (BULK_RE.test(src)) score.SKIP += 9;
      if (!noAcc && /(?<![\p{L}\p{N}])\d{1,3}\s*bàn(?![\p{L}\p{N}])/u.test(src.slice(0, 200))) {
        score.OFF += 9;
        offWhy.ban = (offWhy.ban || 0) + 9;
      }
      if (score.SKIP >= 9) return { intent: "SKIP", confidence: 0.9, evidence, sold, off: "" };
      const strongOff = ["giai", "spam", "ban", "clb", "khac"].some((k) => (offWhy[k] || 0) >= 9);
      if (offWhy.giai && offWhy.giai < 9) {
        score.OFF -= offWhy.giai;
        delete offWhy.giai;
      }
      if (score.OFF >= 6 && (strongOff || score.OFF >= Math.max(score.MUA, score.BAN))) {
        const why = Object.entries(offWhy).sort((a, b) => b[1] - a[1])[0];
        return { intent: "OFF", confidence: 0.85, evidence, sold, off: why ? why[0] : "khac" };
      }
      const order = ["MUA", "BAN", "HOI_DAP", "KHAC"].map((k) => [k, score[k]]).sort((a, b) => b[1] - a[1]);
      let [intent, best] = order[0];
      const second = order[1][1];
      if (best < 3) {
        if (score.OFF >= 3 && !hasCue) return { intent: "OFF", confidence: 0.6, evidence, sold, off: Object.keys(offWhy)[0] || "khac" };
        if ((hasCue || prod && prod.brand) && (images >= 1 || hasPrice || sellSig >= 1)) return { intent: "BAN", confidence: 0.55, evidence, sold, off: "" };
        return { intent: "KHAC", confidence: 0.4, evidence, sold, off: "" };
      }
      const conf = 0.5 + 0.49 * Math.min(1, (best - second) / 8);
      return { intent, confidence: Math.round(conf * 100) / 100, evidence, sold, off: "" };
    }
    function extractPrice(raw) {
      const t = strip(raw);
      let m = t.match(/(?<![\d.])(\d{1,3})\s*(?:tr|m|trieu|cu)\s*x+(?![a-z])/);
      if (m) return { value: Math.round((+m[1] + 0.5) * 1e6), raw: m[0], approx: true };
      m = t.match(/(?<![\d.])(\d{1,3})\s*(?:tr|m|trieu|cu)\s*(\d)(?!\d)/);
      if (m) return { value: Math.round((+m[1] + +m[2] / 10) * 1e6), raw: m[0] };
      m = t.match(/(?<![\d.])(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:trieu|tr|cu|m)(?![a-z])/);
      if (m) {
        const tail = t.slice(m.index + m[0].length, m.index + m[0].length + 8);
        if (/^\s*(x|hon|trung|xx)/.test(tail)) return { value: null, raw: (m[0] + tail.split(/\s/)[0]).trim() };
        return { value: Math.round(parseFloat(m[1].replace(",", ".")) * 1e6), raw: m[0] };
      }
      m = t.match(/(?<![\d.])(\d{1,3}(?:[.,]\d{3}){1,3})\s*(?:d|vnd|dong)?(?![\d])/);
      if (m) {
        const v = +m[1].replace(/[.,]/g, "");
        if (v >= 5e4) return { value: v, raw: m[0] };
      }
      m = t.match(/(?<![\d.])(\d{2,4})\s*k(?![a-z])/);
      if (m) return { value: +m[1] * 1e3, raw: m[0] };
      return { value: null, raw: "" };
    }
    var G_TRADE = /(trade|trande|sang ngang|gl qua|giao lưu qua|kèo đổi|kèo trade|đổi chéo|bù trừ|cần đổi|muốn đổi|đổi sang|đổi qua|đổi gấp|đổi bù|tìm kèo)/iu;
    var G_SELLW = /(pass|(?<![\p{L}])bán|(?<![\p{L}])bay(?![\p{L}])|thanh lý|(?<![\p{L}])tly(?![\p{L}])|(?<![\p{L}])xả|sale|giá\s*[:：]|(?<![\p{L}])zá(?![\p{L}])|ra đi|nhượng)/iu;
    var G_BUYW = /(cần mua|tìm mua|cần tìm(?! kèo)|(?<![\p{L}])tìm (?!kèo|chủ)|(?<![\p{L}])(kiếm|kím) (?!kèo)|(?<![\p{L}])mua(?![\p{L}])|ai có|ai pass|ai để lại|có bác nào|có ai|để lại cho (e|em|mình|m|tôi)(?![\p{L}]))/iu;
    var G_PRICE = /(\d+([.,]\d+)?\s*(m|tr|triệu|củ|đ|₫|k|mx|trx|đòn)(?![\p{L}])|\d+m\d|\d+x+\s*(m|tr|củ|đ)?(?![\p{L}])|hơn \d|giá|(?<![\p{L}])zá)/iu;
    var G_SHOP = /(mình thu|em thu |bên mình thu|thu mua|thu hết|thu gom|vỡ mâm|né thợ)/iu;
    var G_SERVICE = /((ai|chỗ nào|bên nào|ở đâu|có ai|thợ nào|nơi nào|địa chỉ).{0,30}(?<!đã |mới |vừa )(làm ren|thay ren|đổi ren|thay tẩy|lên tẩy|nắn|sửa|spa|quấn tay|thay da))|((làm ren|thay ren|đổi ren|thay tẩy|nắn ngọn|sửa gậy|quấn tay).{0,25}(ở đâu|chỗ nào|bên nào|không|ko|k)\s*(ạ|nhỉ|mn|ae)?\s*\??\s*$)/iu;
    var G_ASK_PRICE = /(giá giờ sao|giá sao|bán (được|đc) (bao nhiêu|bnh|bn)|pass( lướt lại)? (được|đc) (bao nhiêu|bnh|bn)|định giá|(đc|được) bao nhiêu|giá bao nhiêu hợp lý|check (fake|real)|fake hay real|real hay fake)/iu;
    var G_ACC = /(tam giác|vòng cao su|(?<![\p{L}])bóng(?![\p{L}])|(?<![\p{L}])lơ(?![\p{L}])|găng|(?<![\p{L}])nỉ(?![\p{L}])|(?<![\p{L}])rọ(?![\p{L}])|giá để cơ|kẹp lơ|hộp lơ|bịt ren|đầu tẩy|tẩy hộp|bộ bi|(?<![\p{L}])cúp(?![\p{L}])|máy lau|đế cơ|đầu cơ|da kỳ đà|da kì đà|ống đựng|(?<![\p{L}])bàn(?![\p{L}]))/iu;
    var G_CUE = /(bida|bi-a|bi a|billiard|biliard|pool|carom|3 băng|ba băng|carbon|cacbon|(?<![\p{L}])cb(?![\p{L}])|mộc|(?<![\p{L}])gỗ(?![\p{L}])|(?<![\p{L}])ren(?![\p{L}])|radial|uniloc|lướt|tẩy|phíp|cues?(?![\p{L}])|jump|break)/iu;
    var S_PARTS = /(ngọn|chuôi|(?<!chống )gậy(?!\s?(tự sướng|selfie|chống|golf|bóng chày|baseball|leo núi|trekking|ba toong|như ý|massage|chụp|điện|ông))|bida|bi-a|(?<![\p{L}])bi a(?![\p{L}])|billiard|biliard|(?<![\p{L}])cues?(?![\p{L}])|carom|3 băng|ba băng|(?<![\p{L}])tẩy(?![\p{L}])|radial|uniloc|phíp|ren vặn|bocote|chuii|(?<![\p{L}\p{N}])(8|9|10|15)\s?bi(?![\p{L}])|giải đấu|(?<![\p{L}\p{N}])(zan|cb|pool)(?![\p{L}\p{N}])|da k[ìỳ] đà|cuelees|zanetti|tulip|jflowers|predator|cuetec|mezz|kamui|taom|rhino|(?<![\p{L}])peri(?![\p{L}])|(?<![\p{L}])revo(?![\p{L}])|cynergy|(?<![\p{L}])cyn(?![\p{L}])|dvlm|propel|(?<![\p{L}])(cp|pte?|jf|vk|cw)-?\d{1,2}(?![\p{L}\p{N}])|(?<![\p{L}])cơ (cus|cb|phá|nhảy|carbon|cacbon|mộc|lướt|bida|bi-a|\d)|(cây|bộ) cơ(?![\p{L}])|cây (cabon|carbon|cacbon)|bao (cơ|evo|jf|jflowers|peri|hornet|honet|mezz|cuetec|3x5)(?![\p{L}])|raptory|tarik|yfen|nối (dài|cơ|peri|pre|cuetec))/giu;
    var J_RE = /(?<![\p{L}])(gopro|go pro|telesin|insta360|osmo|action \d|main|ram|cpu|vga|rtx|gtx|ssd|iphone|ipad|macbook|laptop|samsung|xiaomi|camera|lumix|mirrorless|xe máy|wave|ô tô|ôtô|căn hộ|nhà cấp|sổ hồng|đất nền|phòng ngủ|2pn2wc|bcons|ielts|tuyển|assessment|ngữ pháp|grammar|techcombank|chatgpt|bệ hạ|hoàng hậu|bạch nguyệt|ngôn tình|leagueoflegends|liên quân|fc online|ovr|aram|miến|phở|sữa chua|rau má|trà sữa|cua biển|cháo lòng|in logo|prewedding|mẫu ảnh|piano|loafer|odo|biển số|phân khối|đập thùng|cá hồi|sashimi|keycap|dongle|bàn phím|tư vấn nhanh|chia sẻ về|thông báo tuyển|vinwonders|lưu trú|đã full|\[full\]|full \|\||ly hôn|tân hôn|ký ức|chương \d+|tổng tài|thái tử|pháo tàu|ghẹ|bánh|lẩu|cơm|dimsum)(?![\p{L}])/iu;
    var BR_OK = /* @__PURE__ */ new Set(["predator", "cuetec", "mezz", "kamui", "taom", "jflowers", "rhino", "peri", "dvlm", "fury", "lucasi", "pechauer", "viking", "josey", "cynergy", "exceed", "meucci", "tarik", "yfen", "raptory", "adam", "way"]);
    var A_RE = /(?<![\p{L}])(phá|nhảy|nối|cus|custom|mộc|carbon|cacbon)(?![\p{L}])/iu;
    var B_RE = /(?<![\p{L}])(pass|bay|tìm|cần|lướt|gdtt|fix|kv|kvuc|ib|ibox|thanh lý)(?![\p{L}])/iu;
    var C_RE = /(bao\s?\d\s?x\s?\d|\d\s?mx|(?<![\d.])\d{1,2}m\d?(?![\p{L}\d])|\d{1,3}\s?(tr|k)\d?(?![\p{L}]))/iu;
    function cueScore(text, prod) {
      const t = lower(text || "");
      const hits = /* @__PURE__ */ new Set();
      for (const m of t.matchAll(S_PARTS)) hits.add(m[0].trim());
      let S = hits.size;
      const J = J_RE.test(t) ? 1 : 0;
      if (prod && prod.model && prod.brand && !J) S += 1;
      else if (prod && prod.brand && BR_OK.has(lower(prod.brand)) && !hits.size && !J && /(?<![\p{L}])(pass|bay|tìm|cần|lướt|bán|gdtt|ib)(?![\p{L}])/.test(t)) S += 1;
      const abc = A_RE.test(t) && B_RE.test(t) && C_RE.test(t);
      const ok = S >= 2 || S === 1 && !J || S === 0 && !J && abc && t.length <= 400;
      return { S, J, abc, ok };
    }
    function cueRelevant(text, prod) {
      return cueScore(text, prod).ok;
    }
    var CM_UP = /^[\s.+\-\d*!?,]*(up|bump|đẩy|đẩy bài|up bài|\+1|tt|ok|oke|đã bán|sold|hết|hót|hot|đỉnh|đẹp|đẹp quá|quá đẹp|xinh|ngon|ủng hộ|theo dõi|follow|hóng|chấm|đã chốt|nét|keng|xịn)?[\s.!+\-]*$/iu;
    var CM_THO = /(bên (em|mình|anh|chị|shop|xưởng)|shop (em|mình|bên)|(em|mình|anh) chuyên|nhận (làm|đóng|sửa|thay|độ|custom|ghép|thu mua|ký gửi|gia công|spa)|làm (tẩy|đầu|ngọn|chuôi|phíp)|thay (tẩy|phíp)|ký gửi|thu mua|chuyên (cơ|gậy|bida|bi-a|phụ kiện)|uy tín|xưởng|ủng hộ (shop|em|mình))/iu;
    var CM_PHONE = /(liên hệ (em|mình|zalo|sđt|hotline)|zalo|(?<![\p{L}])zl(?![\p{L}])|sđt|hotline|(?<!\d)0\d{9}(?!\d)|(?<!\d)0\d{2,3}[.\s]\d{3}[.\s]\d{3,4}(?!\d))/iu;
    var CM_HAVE = /(?<![\p{L}])(e|em|m|mình|mk|t|tôi|a|anh|bên e|bên m)\s+(có|còn|sẵn|đang có|cũng có|có sẵn|dư)(?![\p{L}])(?!\s*(nhu cầu|cần|muốn|quan tâm|hỏi|ý|thể|được không|đc không))(?!\s*(không|ko|k|kh|hông|hok|chưa)(?![\p{L}])|\s*\?)|(?<![\p{L}])(có|còn) (nè|nhé|nha|ạ|đây)(?![\p{L}])|nhận trade|^\s*(cần|e cần|em cần|mình cần)?\s*(bay|pass|bán|thanh lý|ra đi|để lại)(?![\p{L}])|(?<![\p{L}])(pass|bay|để lại|nhượng) (lại )?(cho )?(bạn|b|ae|a|anh|em)(?![\p{L}])/iu;
    var CM_BUY = /(còn (không|ko|k|kh|hok|hông|hong|chưa)\b|còn (hàng|cây|ko|k)\b|con ko\b|còn nha\?|(giá|gía|zá) (sao|bao nhiêu|bn|bnh|thế nào|nhiêu|cuối|ntn)|bao nhiêu|(?<![\p{L}])(bn|bnh)(?![\p{L}])|nhiêu (vậy|v|ạ)|(?<![\p{L}])(ib|inb|ibox|inbox|pm|check ib)(?![\p{L}])|(?<![\p{L}])(em|mình|anh|tôi|e|m) (lấy|mua|chốt|xin|muốn|quan tâm)|(lấy|chốt|giữ) (giúp|hộ|cho)|để (lại )?(em|mình|cho)|xin (giá|ảnh|thêm|clip|video|hình|in4|info|zalo|zl|sđt|sdt|số|địa chỉ)|(gửi|cho xin|send) (ảnh|hình|clip|video|thêm)|có ship|ship (về|ra|tới|vào|cod)|ở đâu|khu vực nào|kv nào|bớt (không|ko|chút|tí)|fix (không|ko|chút|nhiều|bao nhiêu)|giảm (chút|thêm|giá)|trade (không|ko)|đổi (không|ko|được không)|(?<![\p{L}])cho (em|mình) (xin|hỏi|mượn)|xem (trực tiếp|hàng)|gdtt (được|đc|không|ko)|(?<![\p{L}])tìm|cần mua|đang tìm|cũng đang tìm)/iu;
    var CM_IB_ONLY = /^(ib|inb|inbox|ibox|pm|check ib|check inbox|chấm ib)\s*(e|em|m|mình|mk|mih|mìh|a|anh|t|tôi|nha|nhé|ạ|ah|bạn|b|thử)?\s*(nha|nhé|ạ|ah|bạn|b|thử|ơi)?\s*[.!]*$/iu;
    var CM_PRICE = /^\s*\d+[\d.,]*\s*(tr|triệu|đ|m|k|củ|cu)\s*\d*/iu;
    var CM_PRAISE = /(đẹp|xinh|ngon|đỉnh|chất|keng|xịn|tuyệt|wow|bá|nét|sang|mê)/iu;
    var CM_OFFER_START = /^\s*(e |em |m |mình |t |tôi |a |anh )?(sẵn|sẳn|dư|có|đang có)(?![\p{L}])(?!\s*(ai|không|ko|k|kh|nhu cầu|cần|muốn)(?![\p{L}]))/iu;
    var CM_SELLER_IB = /(?<![\p{L}])(ib|inb|inbox|ibox|pm)\s+(e|em|m|mình|mk|t|tôi|a|anh)(?![\p{L}]).{0,25}?(tư vấn|sẵn+|sẳn+|có(?!\s*(không|ko|k|kh|hông|hok|chưa)(?![\p{L}]))|bao(?!\s*(nhiêu|nhiu|nhieu|nh|n)(?![\p{L}]))|đủ|nhiều|mẫu|ngọn|chuôi)(?![\p{L}])/iu;
    var CM_BUY2 = /(?<![\p{L}])(em|e|mình|mk|anh|a|tôi|t|m)\s+cần(?![\p{L}])|^cần(?![\p{L}])|(?<![\p{L}])(precio|price|how much|cuánto|cuanto)(?![\p{L}])|(?<![\p{L}])kèm(?![\p{L}]).{0,30}(luôn|được|đc|không|ko)(?![\p{L}])/iu;
    function classifyComment(text, { tho = false, postIntent = "BAN" } = {}) {
      const t = String(text || "").replace(/\s+/g, " ").trim();
      const onMua = postIntent === "MUA";
      if (!t) return { kind: "UP", why: "tr\u1ED1ng" };
      if (t.length <= 16 && CM_UP.test(t) && !/^(còn|chốt)$/i.test(t) && !CM_BUY2.test(t)) return { kind: "UP", why: "\u0111\u1EA9y b\xE0i / theo d\xF5i / khen" };
      if (/^@/.test(t) && /^@?\S+(\s@?\S+){0,2}$/.test(t)) return { kind: "KHAC", why: "g\u1EAFn th\u1EBB b\u1EA1n" };
      if (CM_THO.test(t) && !/^(còn|giá|bao nhiêu)/i.test(t)) return { kind: "THO", why: "ch\xE0o d\u1ECBch v\u1EE5 / nh\u1EADn l\xE0m" };
      const priced = /(?<![\p{L}\d])\d+(?:[.,]\d+)?\s*(?:triệu|tr|m|k|củ|nghìn|ngàn|đ|vnd)[\dx]*(?![\p{L}])/iu.test(t) || /(?<!\d)(?:\d{1,3}(?:[., ]\d{3}){1,2}|\d{5,9})(?!\d)/u.test(t);
      if (priced && new RegExp("(?<!\\p{L})(?:c\xF3|s\u1EB5n|new|l\u01B0\u1EDBt|ship|k\xE9)(?!\\p{L})", "iu").test(t)) {
        const ask = new RegExp("(?:\\?|(?<!\\p{L})(?:gi\xE1 (?:sao|bao nhi\xEAu|nhi\xEAu|bn)|(?:c\xF2n|c\xF3|ship|\u0111\u01B0\u1EE3c)(?: [^ ]+){0,4} (?:kh\xF4ng|ko|k|kh)|xin gi\xE1|l\u1EA5y|t\xECm|c\u1EA7n mua|ki\u1EBFm)(?!\\p{L}))", "iu").test(t);
        if (!ask) return { kind: "NGUON", why: "ch\xE0o h\xE0ng c\xF3 gi\xE1" };
        if (!onMua) return { kind: "MUA", why: "h\u1ECFi mua k\xE8m gi\xE1" };
      }
      if (/^k[ée](?![\p{L}])/iu.test(t)) return /(?<![\p{L}])(tìm|cần mua|mua|kiếm|săn)(?![\p{L}])/iu.test(t) ? { kind: "MUA", why: "k\xE9: c\u0169ng \u0111ang t\xECm mua" } : { kind: "NGUON", why: "k\xE9: \u0111\u0103ng b\xE1n chung" };
      if (CM_SELLER_IB.test(t)) return { kind: "NGUON", why: "r\u1EE7 ib \u0111\u1EC3 ch\xE0o h\xE0ng (ng\u01B0\u1EDDi b\xE1n)" };
      const buy = CM_BUY.test(t) || CM_BUY2.test(t) || /(?<![\p{L}])(nhiu|bnhiu|bao nhiu|góp|trả góp)(?![\p{L}])|(?<![\p{L}])lẻ (bao|k|ko|không|được|đc)(?![\p{L}])/iu.test(t);
      if (CM_HAVE.test(t) || CM_OFFER_START.test(t) || /(?<![\p{L}])(sẵn+|sẳn+)(?![\p{L}])(?!\s*(không|ko|k|kh)(?![\p{L}]))/iu.test(t)) return { kind: "NGUON", why: "ng\u01B0\u1EDDi c\xF3 h\xE0ng" };
      if (t.length >= 30 && !/\?/.test(t) && !buy && cueScore(t, null).S > 0 && C_RE.test(t)) return { kind: "NGUON", why: "li\u1EC7t k\xEA h\xE0ng + gi\xE1" };
      if (CM_PHONE.test(t) && !buy) return { kind: "THO", why: "\u0111\u1EC3 l\u1EA1i s\u1ED1 \u0111i\u1EC7n tho\u1EA1i / zalo" };
      if (onMua) {
        if (CM_IB_ONLY.test(t) || CM_PRICE.test(t) || t.length <= 30 && /^(check |chấm )?(ib|inb|inbox|ibox|pm)(?![\p{L}])/iu.test(t)) return { kind: "NGUON", why: "tr\u1EA3 l\u1EDDi ng\u01B0\u1EDDi t\xECm mua (c\xF3 h\xE0ng)" };
        if (!/(?<![\p{L}])(tìm|cần mua|kiếm|săn)(?![\p{L}])/iu.test(t) && (cueScore(t, null).S > 0 || C_RE.test(t))) return { kind: "NGUON", why: "tr\u1EA3 l\u1EDDi ng\u01B0\u1EDDi t\xECm mua: n\xEAu h\xE0ng / gi\xE1" };
      }
      if (buy || !onMua && CM_PRICE.test(t)) return { kind: onMua ? "KHAC" : "MUA", why: onMua ? "h\u1ECFi d\u01B0\u1EDBi b\xE0i t\xECm mua" : "h\u1ECFi mua / tr\u1EA3 gi\xE1" };
      if (t.length <= 50 && CM_PRAISE.test(t) && !/\?/.test(t)) return { kind: "UP", why: "khen" };
      if (tho) return { kind: "THO", why: "ng\u01B0\u1EDDi trong danh s\xE1ch Dealer / th\u1EE3" };
      return { kind: "KHAC", why: "" };
    }
    function aiGuard(text, ai, prod, images = 0) {
      const t = lower(text);
      if (ai.intent !== "MUA" && ai.intent !== "BAN") return { intent: ai.intent, why: "" };
      const hasCue = CUE_WORD_RE.test(t) || G_CUE.test(t) || !!(prod && (prod.brand && !prod.accBrand || prod.type && prod.type !== "Ph\u1EE5 ki\u1EC7n"));
      const sell = G_SELLW.test(t), buy = G_BUYW.test(t);
      const cueBrand = !!(prod && prod.brand && !prod.accBrand);
      if (G_SHOP.test(t) && ai.intent === "MUA") return { intent: "SKIP", why: "shop \u0111i thu mua" };
      if (ai.intent === "MUA" && sell && !buy) return { intent: "BAN", why: "ch\u1EEF b\xE1n, kh\xF4ng c\xF3 ch\u1EEF t\xECm/mua" };
      if (G_TRADE.test(t) && !(ai.intent === "BAN" ? sell || G_PRICE.test(t) : buy)) return { intent: "KHAC", why: "ch\u1EC9 mu\u1ED1n \u0111\u1ED5i ch\xE9o (trade)" };
      if (G_SERVICE.test(t)) return { intent: "OFF", off: "dichvu", why: "t\xECm d\u1ECBch v\u1EE5" };
      if (G_ASK_PRICE.test(t) && !/(giá\s*[:：]|\bzá\b)/iu.test(t)) return { intent: "HOI_DAP", why: "h\u1ECFi gi\xE1 / check th\u1EADt gi\u1EA3" };
      if (G_ACC.test(t) && !cueBrand && !(prod && (prod.model || prod.type && prod.type !== "Ph\u1EE5 ki\u1EC7n")) && !/(ngọn|chuôi|gậy|phá|nhảy|combo)/iu.test(t)) return { intent: "OFF", off: "phukien", why: "ph\u1EE5 ki\u1EC7n / b\xE0n" };
      if (!hasCue && !/\d/.test(t) && !(ai.intent === "BAN" && images > 0)) return { intent: "KHAC", why: "kh\xF4ng nh\u1EAFc g\xEC t\u1EDBi g\u1EADy, kh\xF4ng c\xF3 gi\xE1" };
      return { intent: ai.intent, why: "" };
    }
    var CATS = ["Nguy\xEAn c\xE2y", "Ng\u1ECDn m\u1ED9c", "Ng\u1ECDn carbon", "Ng\u1ECDn", "Chu\xF4i", "Ph\xE1", "Nh\u1EA3y", "Ph\xE1 nh\u1EA3y", "Bao", "Ph\u1EE5 ki\u1EC7n"];
    var catGroup = (t) => String(t || "").startsWith("Ng\u1ECDn") ? "Ng\u1ECDn" : t || "";
    var NOT_SOLO = /* @__PURE__ */ new Set([
      "sport",
      "air",
      "sky",
      "united",
      "ghost",
      "pilot",
      "ultimate",
      "walnut",
      "lux",
      "venom",
      "david",
      "shane",
      "bravo",
      "prestige",
      "chroma",
      "crack",
      "tiger",
      "a2",
      "p2",
      "p3",
      "v10",
      "v30",
      "m6",
      "ak",
      "tw",
      "la",
      "zr",
      "bk",
      "go",
      "pro3",
      "pro 3",
      "ca1",
      "exa",
      "gd",
      "crb",
      "cls",
      "plus"
    ]);
    function compileTaxonomy(tx) {
      const types = (tx.types || []).map((t) => {
        const ws = t.words.map((w) => lower(w));
        return { name: t.name, words: ws.map((w) => ({
          w,
          acc: phraseRe(w),
          noacc: phraseRe(strip(w)),
          plainDup: strip(w) === w && ws.some((o) => o !== w && strip(o) === w)
        })) };
      });
      const materials = Object.entries(tx.materials || {}).map(([name, ws]) => ({ name, res: ws.map((w) => phraseRe(strip(w))) }));
      const owners = {};
      const brands = (tx.brands || []).map((b) => {
        const B = { name: b.name, defaultType: b.defaultType || "", aliases: (b.aliases || []).map((a) => ({ k: strip(a), re: phraseRe(strip(a)) })).filter((a) => a.k), models: [] };
        for (const m of b.models || []) {
          for (const k of [...new Set([m.name, ...m.aliases || []].map(strip).filter(Boolean))]) {
            B.models.push({ name: m.name, type: m.type || "", k, re: phraseRe(k) });
            (owners[k] = owners[k] || /* @__PURE__ */ new Set()).add(b.name);
          }
        }
        B.models.sort((x, y) => y.k.length - x.k.length);
        return B;
      });
      const solo = [];
      for (const B of brands) for (const m of B.models)
        if (owners[m.k].size === 1 && !NOT_SOLO.has(m.k) && (/[a-z]/.test(m.k) && (m.k.length >= 3 || /\d/.test(m.k)) || /^\d{3}[-\/ ^³]?\d$/.test(m.k))) solo.push({ ...m, brand: B.name, B });
      solo.sort((x, y) => y.k.length - x.k.length);
      return { types, materials, brands, solo, known: new Set(Object.keys(owners).concat(brands.flatMap((b) => b.aliases.map((a) => a.k)))) };
    }
    var compileDict = compileTaxonomy;
    var BAO_GUARANTEE = /\bbao\s+(check|test|zin|real|ship|đổi|doi|dùng|dung|xài|xai|sài|sai|đẹp|dep|kiểm|kiem|chất|chat|uy tín|uy tin|giá|gia|thợ|tho|hết|het|bể|be|nứt|nut|cong|thẳng|thang|ngon|chuẩn|chuan|ae|anh em|lắp đặt|lap dat|vận chuyển|van chuyen|giờ|gio|lâu|lau|nhiêu|nhieu|nhiều|tuổi|xa)(?![\p{L}\p{N}])/giu;
    function firstHit(re, text) {
      if (re.key && !text.includes(re.key)) return -1;
      re.lastIndex = 0;
      const m = re.exec(text);
      return m ? m.index : -1;
    }
    var ACC_BEFORE = /(?<![\p{L}])(tay|tip|da|ren|dau)\s*$/u;
    function mainHit(re, text) {
      if (re.key && !text.includes(re.key)) return -1;
      re.lastIndex = 0;
      let m;
      while (m = re.exec(text)) {
        if (!ACC_BEFORE.test(text.slice(Math.max(0, m.index - 12), m.index))) return m.index;
        if (m[0] === "") re.lastIndex++;
      }
      return -1;
    }
    function extractProduct(message, cx) {
      const blank = (s) => s.replace(BAO_GUARANTEE, (m) => " ".repeat(m.length));
      const head = String(message || "").slice(0, 400);
      const noAcc = accentRatio(head) < 0.03;
      const acc = blank(lower(head)), t = blank(strip(head));
      let B = null, bPos = 1e9;
      for (const b of cx.brands) for (const a of b.aliases) {
        const p = mainHit(a.re, t);
        if (p >= 0 && p < bPos) {
          bPos = p;
          B = b;
        }
      }
      if (!B) {
        for (const b of cx.brands) if (b.defaultType === "Ph\u1EE5 ki\u1EC7n" || b.defaultType === "Bao") for (const a of b.aliases) {
          const p = firstHit(a.re, t);
          if (p >= 0 && p < bPos) {
            bPos = p;
            B = b;
          }
        }
      }
      let M = null, mPos = 1e9;
      const scan = (list) => {
        for (const mo of list) {
          const p = firstHit(mo.re, t);
          if (p >= 0 && (p < mPos || p === mPos && mo.k.length > M.k.length)) {
            mPos = p;
            M = mo;
          }
        }
      };
      if (B) scan(B.models);
      if (!M && (!B || !B.models.length || bPos > 60)) {
        scan(cx.solo);
        if (M && (!B || mPos < bPos)) B = M.B;
        else if (M && B && M.B !== B) M = null;
      }
      let type = "", tPos = 1e9;
      for (const ty of cx.types) for (const w of ty.words) {
        if (!noAcc && w.plainDup) continue;
        if (ty.name === "Ph\u1EE5 ki\u1EC7n" && M && M.type !== "Ph\u1EE5 ki\u1EC7n") continue;
        const p = noAcc ? firstHit(w.noacc, t) : firstHit(w.acc, acc);
        if (p >= 0 && p < tPos) {
          tPos = p;
          type = ty.name;
        }
      }
      if (type === "Ph\u1EE5 ki\u1EC7n") {
        const other = cx.types.filter((x) => x.name !== "Ph\u1EE5 ki\u1EC7n").some((x) => x.words.some((w) => !(!noAcc && w.plainDup) && (noAcc ? firstHit(w.noacc, t) : firstHit(w.acc, acc)) >= 0));
        if (other) {
          type = "";
          tPos = 1e9;
          for (const ty of cx.types) if (ty.name !== "Ph\u1EE5 ki\u1EC7n") for (const w of ty.words) {
            if (!noAcc && w.plainDup) continue;
            const p = noAcc ? firstHit(w.noacc, t) : firstHit(w.acc, acc);
            if (p >= 0 && p < tPos) {
              tPos = p;
              type = ty.name;
            }
          }
        }
      }
      if (type === "Ph\u1EE5 ki\u1EC7n" && B && B.defaultType !== "Ph\u1EE5 ki\u1EC7n" && tPos > bPos) {
        type = "";
        tPos = 1e9;
      }
      if (type && M && M.type && tPos > mPos + M.k.length + 6) type = "";
      let typeSrc = type ? "bai" : "";
      if (type === "Ng\u1ECDn") {
        const win = t.slice(tPos, tPos + 32);
        const mat = cx.materials.find((m) => m.res.some((re) => firstHit(re, win) > 0));
        if (mat) type = mat.name;
        else if (M && M.type.startsWith("Ng\u1ECDn")) type = M.type;
      }
      if (!type && M && M.type) {
        type = M.type;
        typeSrc = "model";
      }
      if (!type && B && B.defaultType) {
        type = B.defaultType;
        typeSrc = "hang";
      }
      const brand = B ? B.name : "", model = M ? M.name : "";
      return { type, brand, model, name: [type, brand, model].filter(Boolean).join(" "), typeSrc, accBrand: !!(B && B.defaultType === "Ph\u1EE5 ki\u1EC7n") };
    }
    var HCM_W = [
      "hcm",
      "tphcm",
      "tp hcm",
      "tp.hcm",
      "h\u1ED3 ch\xED minh",
      "s\xE0i g\xF2n",
      "saigon",
      "sg",
      "sgn",
      "th\u1EE7 \u0111\u1EE9c",
      "g\xF2 v\u1EA5p",
      "b\xECnh th\u1EA1nh",
      "t\xE2n b\xECnh",
      "t\xE2n ph\xFA",
      "ph\xFA nhu\u1EADn",
      "b\xECnh t\xE2n",
      "c\u1EE7 chi",
      "h\xF3c m\xF4n",
      "nh\xE0 b\xE8",
      "b\xECnh ch\xE1nh",
      "c\u1EA7n gi\u1EDD",
      "b\xECnh d\u01B0\u01A1ng",
      "d\u0129 an",
      "thu\u1EADn an",
      "th\u1EE7 d\u1EA7u m\u1ED9t",
      "tdm",
      "b\u1EBFn c\xE1t",
      "t\xE2n uy\xEAn",
      "bi\xEAn h\xF2a",
      "bi\xEAn ho\xE0",
      "long th\xE0nh",
      "nh\u01A1n tr\u1EA1ch",
      "hcmc",
      "tp.th\u1EE7 \u0111\u1EE9c",
      "t\xE2n s\u01A1n nh\u1EA5t",
      "ph\xFA m\u1EF9 h\u01B0ng",
      "th\u1EE7 thi\xEAm",
      "l\xE0ng \u0111\u1EA1i h\u1ECDc",
      "kv hcm",
      "kvhcm",
      "kv sg",
      "quanh hcm",
      "trong nam"
    ];
    var KHAC_W = [
      "h\xE0 n\u1ED9i",
      "hn",
      "hnoi",
      "ha noi",
      "th\u1EE7 \u0111\xF4",
      "c\u1EA7u gi\u1EA5y",
      "\u0111\u1ED1ng \u0111a",
      "h\xE0 \u0111\xF4ng",
      "long bi\xEAn",
      "thanh xu\xE2n",
      "ho\xE0ng mai",
      "gia l\xE2m",
      "t\xE2y m\u1ED7",
      "t\u1EEB li\xEAm",
      "m\u1EF9 \u0111\xECnh",
      "hai b\xE0 tr\u01B0ng",
      "ba \u0111\xECnh",
      "ho\xE0n ki\u1EBFm",
      "t\xE2y h\u1ED3",
      "\u0111\xF4ng anh",
      "s\xF3c s\u01A1n",
      "\u0111\xE0 n\u1EB5ng",
      "dnang",
      "\u0111n\u1EB5ng",
      "h\u1EA3i ph\xF2ng",
      "c\u1EA7n th\u01A1",
      "\u0111\u1ED3ng nai",
      "v\u0169ng t\xE0u",
      "b\xE0 r\u1ECBa",
      "brvt",
      "nha trang",
      "kh\xE1nh h\xF2a",
      "hu\u1EBF",
      "vinh",
      "ngh\u1EC7 an",
      "thanh h\xF3a",
      "thanh ho\xE1",
      "qu\u1EA3ng ninh",
      "h\u1EA1 long",
      "b\u1EAFc ninh",
      "b\u1EAFc giang",
      "h\u1EA3i d\u01B0\u01A1ng",
      "h\u01B0ng y\xEAn",
      "nam \u0111\u1ECBnh",
      "th\xE1i b\xECnh",
      "ninh b\xECnh",
      "v\u0129nh ph\xFAc",
      "ph\xFA th\u1ECD",
      "th\xE1i nguy\xEAn",
      "l\xE2m \u0111\u1ED3ng",
      "\u0111\xE0 l\u1EA1t",
      "b\u1EA3o l\u1ED9c",
      "bu\xF4n ma thu\u1ED9t",
      "bmt",
      "\u0111\u1EAFk l\u1EAFk",
      "gia lai",
      "pleiku",
      "kon tum",
      "quy nh\u01A1n",
      "b\xECnh \u0111\u1ECBnh",
      "qu\u1EA3ng ng\xE3i",
      "qu\u1EA3ng nam",
      "h\u1ED9i an",
      "tam k\u1EF3",
      "phan thi\u1EBFt",
      "b\xECnh thu\u1EADn",
      "ninh thu\u1EADn",
      "phan rang",
      "long an",
      "ti\u1EC1n giang",
      "m\u1EF9 tho",
      "b\u1EBFn tre",
      "v\u0129nh long",
      "tr\xE0 vinh",
      "s\xF3c tr\u0103ng",
      "an giang",
      "long xuy\xEAn",
      "ch\xE2u \u0111\u1ED1c",
      "ki\xEAn giang",
      "r\u1EA1ch gi\xE1",
      "ph\xFA qu\u1ED1c",
      "c\xE0 mau",
      "b\u1EA1c li\xEAu",
      "t\xE2y ninh",
      "b\xECnh ph\u01B0\u1EDBc",
      "\u0111\u1ED3ng xo\xE0i",
      "\u0111\u1ED3ng th\xE1p",
      "cao l\xE3nh",
      "h\u1EADu giang",
      "qu\u1EA3ng b\xECnh",
      "qu\u1EA3ng tr\u1ECB",
      "h\xE0 t\u0129nh",
      "l\xE0o cai",
      "y\xEAn b\xE1i",
      "s\u01A1n la",
      "\u0111i\u1EC7n bi\xEAn",
      "l\u1EA1ng s\u01A1n",
      "cao b\u1EB1ng",
      "h\xE0 giang",
      "tuy\xEAn quang",
      "h\xF2a b\xECnh",
      "h\xE0 nam",
      "ngo\xE0i b\u1EAFc",
      "mi\u1EC1n b\u1EAFc",
      "mi\u1EC1n trung",
      "mi\u1EC1n t\xE2y",
      "kv hn",
      "kvhn"
    ];
    var regionRes = (ws) => ws.map((w) => phraseRe(strip(w)));
    var HCM_RE = regionRes(HCM_W);
    var KHAC_RE = regionRes(KHAC_W);
    var QUAN_RE = /(?<![\p{L}\p{N}])(q|quận|quan)\s?\.?\s?(1[0-2]|[1-9])(?![\p{L}\p{N}])/iu;
    function regionOf(text) {
      const t = strip(String(text || "").slice(0, 1500));
      let best = 1e9, reg = "";
      for (const re of HCM_RE) {
        const p = firstHit(re, t);
        if (p >= 0 && p < best) {
          best = p;
          reg = "HCM";
        }
      }
      const q = t.match(QUAN_RE);
      if (q && q.index < best) {
        best = q.index;
        reg = "HCM";
      }
      for (const re of KHAC_RE) {
        const p = firstHit(re, t);
        if (p >= 0 && p < best) {
          best = p;
          reg = "KHAC";
        }
      }
      return reg;
    }
    var BUD_CTX = /(?<![\p{L}])(tài chính|tai chinh|tchinh|tc|ngân sách|ngan sach|budget|tầm|tam|khoảng|khoang|dưới|duoi|đổ lại|do lai|đổ xuống|do xuong|quay đầu|quay dau|có|co|tầm giá)(?![\p{L}])/iu;
    function budgetOf(text) {
      const t = lower(String(text || "").slice(0, 400)).replace(/(\d)[.,](\d{3})(?!\d)/g, "$1$2");
      if (/(?<![\p{L}])vài trăm|vai tram(?![\p{L}])/iu.test(t)) return 5e5;
      const vals = [];
      const re = /(?<![\p{L}\d])(\d{1,3}(?:[.,]\d)?)\s*(triệu|trieu|tr|củ|cu|mx|m|đ|d|xị|xi|lít|lit|l|k|ka|nghìn|nghin|ngàn|ngan)(\d)?(\s*(rưỡi|ruoi))?(?![\p{L}])/giu;
      let m;
      while (m = re.exec(t)) {
        const n = parseFloat(m[1].replace(",", ".")), u = m[2], tail = m[3] ? Number(m[3]) : 0, half = m[5] ? 0.5 : 0;
        let v = 0;
        if (u === "mx") {
          if (n > 100) continue;
          v = (n + 0.5) * 1e6;
        } else if (/^(triệu|trieu|tr|củ|cu|m|đ|d)$/.test(u)) {
          if (n > 100) continue;
          v = (n + (tail ? tail / 10 : 0) + half) * 1e6;
        } else if (/^(xị|xi|lít|lit|l)$/.test(u)) {
          if (n > 50) continue;
          v = (n + (tail ? tail / 10 : 0)) * 1e5;
        } else {
          if (n < 50) continue;
          v = n * 1e3;
        }
        if (u === "d" || u === "\u0111" || u === "l") {
          const before = t.slice(Math.max(0, m.index - 20), m.index);
          const after = t.slice(m.index + m[0].length, m.index + m[0].length + 25);
          if (!BUD_CTX.test(before) && !/(tìm|tim|kiếm|kiem|cần|can|mua|có|co)/.test(after) && m.index > 3) continue;
        }
        if (v >= 1e5 && v <= 2e8) vals.push(v);
      }
      const bare = /(?<![\p{L}])(tài chính|tai chinh|tchinh|tc|ngân sách|ngan sach|budget)\s*(dưới|duoi|tầm|tam|khoảng|khoang|<)?\s*(\d{1,2}(?:[.,]\d)?)(?![\d\p{L}])/iu.exec(t);
      if (bare) {
        const v = parseFloat(bare[3].replace(",", ".")) * 1e6;
        if (v >= 3e5) vals.push(v);
      }
      return vals.length ? Math.max(...vals) : null;
    }
    function brandsIn(text, cx) {
      const t = strip(String(text || "").slice(0, 500)), out = /* @__PURE__ */ new Set();
      for (const b of cx.brands) if (b.defaultType !== "Ph\u1EE5 ki\u1EC7n" && b.defaultType !== "Bao") {
        for (const a of b.aliases) if (mainHit(a.re, t) >= 0) {
          out.add(b.name);
          break;
        }
      }
      for (const mo of cx.solo) if (!out.has(mo.brand) && mainHit(mo.re, t) >= 0) out.add(mo.brand);
      return [...out];
    }
    var SKIP_CATS = [
      { id: "doi", label: "T\xECm \u0111\u1ED1i / k\xE8o / ng\u01B0\u1EDDi ch\u01A1i (kh\xF4ng ph\u1EA3i mua g\u1EADy)", re: /(?<![\p{L}])((tim|kiem|can tim|can|tuyen) (doi|keo|ban choi|nguoi choi|ae choi|doi thu)|bnvv|ban den|den diem|hang [a-k] (non|tim|kiem|can)|tim doi)(?![\p{L}])/u },
      { id: "lip", label: "C\u01A1 l\xEDp / c\u01A1 3 b\u0103ng, carom (bida kh\xF4ng l\u1ED7)", re: /(?<![\p{L}])(co lip|gay lip|lip|3 bang|ba bang|3c|carom|libre|phang)(?![\p{L}])/u },
      { id: "phukien", label: "Ph\u1EE5 ki\u1EC7n l\u1EBB (t\u1EA9y, g\u0103ng, l\u01A1, n\u1ED1i c\u1EA7n, \u0111\u1EA7u c\u01A1)", acc: /(?<![\p{L}])(tẩy|găng|lơ|nối cần|nối dài|đầu cơ|gọt đầu|ruốc|khăn)(?![\p{L}])/u, re: /(?<![\p{L}])(gang tay|noi can|noi dai|dau co|got dau)(?![\p{L}])/u, ptype: "Ph\u1EE5 ki\u1EC7n" },
      { id: "bao", label: "Bao / t\xFAi \u0111\u1EF1ng c\u01A1", ptype: "Bao" },
      { id: "carbon", label: "G\u1EADy / ng\u1ECDn carbon kh\xF4ng ghi h\xE3ng", re: /(?<![\p{L}])(carbon|cacbon|capbon|cabon|cb)(?![\p{L}])/u, nobrand: true },
      { id: "moc", label: "G\u1EADy / ng\u1ECDn m\u1ED9c kh\xF4ng ghi h\xE3ng", re: /(?<![\p{L}])(moc|go moc|ngon go)(?![\p{L}])/u, nobrand: true },
      { id: "custom", label: "Chu\xF4i / ng\u1ECDn custom (h\xE0ng tr\xF4i n\u1ED5i, kh\xF4ng h\xE3ng)", re: /(?<![\p{L}])(custom|cus|chuoi cus|ngon cus)(?![\p{L}])/u, nobrand: true },
      { id: "combo", label: "Combo c\u1EA3 b\u1ED9 gi\xE1 r\u1EBB (c\u01A1 + bao + g\u0103ng\u2026)", re: /(?<![\p{L}])(combo|tron bo|ca bo|full bo)(?![\p{L}])/u, nobrand: true },
      { id: "khac", label: "Kh\xF4ng ph\u1EA3i g\u1EADy (b\xE0n, ph\xF2ng bida, \u0111\u1EBFm \u0111i\u1EC3m, qu\u1EA7n \xE1o)", re: /(?<![\p{L}])(ban bida|ban bi a|ban lo|mat ban|ni ban|dem diem|phong bida|quan bida|ao quan|quan ao)(?![\p{L}])/u }
    ];
    function skipCatsOf(text, ptype = "", brands = []) {
      const t = strip(String(text || "").slice(0, 500)), a = lower(String(text || "").slice(0, 500)), out = [];
      for (const c of SKIP_CATS) {
        if (c.nobrand && brands.length) continue;
        if (c.id === "phukien" && ptype !== "Ph\u1EE5 ki\u1EC7n" && /(?<![\p{L}])(ngọn|chuôi|gậy|cơ|phá|nhảy|ngon|chuoi|gay|pha|nhay)(?![\p{L}])/u.test(a)) continue;
        if (c.id === "bao" && ptype !== "Bao") continue;
        if (c.ptype && ptype === c.ptype || c.re && c.re.test(t) || c.acc && c.acc.test(a)) out.push(c.id);
      }
      return out;
    }
    var BRAND_GROUPS = [["David Loman", "DVLM"]];
    var BRAND_SPELL = { "David Loman": ["david", "david loman", "davidloman", "dvlm", "dvl", "dvid", "dvlom", "\u0111vlm", "loman"], DVLM: ["david", "david loman", "dvlm", "dvl", "dvid", "dvlom", "loman"] };
    var groupOf = (b) => BRAND_GROUPS.find((g) => g.includes(b)) || [b];
    var _kwRe = /* @__PURE__ */ new Map();
    function kwRe(kw) {
      const k = strip(kw).replace(/\s+/g, " ").trim();
      if (!k) return null;
      if (_kwRe.has(k)) return _kwRe.get(k);
      const re = new RegExp("(?<![a-z0-9])" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s._-]*") + "(?![a-z0-9])", "i");
      _kwRe.set(k, re);
      return re;
    }
    function hasKw(text, kw) {
      const re = kwRe(kw);
      return !!re && re.test(strip(String(text || "").slice(0, 800)));
    }
    var HN_W = [
      "h\xE0 n\u1ED9i",
      "hn",
      "hnoi",
      "ha noi",
      "hanoi",
      "th\u1EE7 \u0111\xF4",
      "c\u1EA7u gi\u1EA5y",
      "\u0111\u1ED1ng \u0111a",
      "h\xE0 \u0111\xF4ng",
      "long bi\xEAn",
      "thanh xu\xE2n",
      "ho\xE0ng mai",
      "gia l\xE2m",
      "t\xE2y m\u1ED7",
      "t\u1EEB li\xEAm",
      "m\u1EF9 \u0111\xECnh",
      "hai b\xE0 tr\u01B0ng",
      "ba \u0111\xECnh",
      "ho\xE0n ki\u1EBFm",
      "t\xE2y h\u1ED3",
      "\u0111\xF4ng anh",
      "s\xF3c s\u01A1n",
      "kv hn",
      "kvhn",
      "kvuc hn",
      "khu v\u1EF1c hn",
      "th\u1EA1ch th\u1EA5t",
      "ho\xE0i \u0111\u1EE9c",
      "thanh tr\xEC",
      "ch\u01B0\u01A1ng m\u1EF9",
      "s\u01A1n t\xE2y"
    ];
    var HN_RE = regionRes(HN_W);
    function isHN(text, groupName = "") {
      const hit = (t2) => HN_RE.some((re) => firstHit(re, t2) >= 0), hcm = (t2) => HCM_RE.some((re) => firstHit(re, t2) >= 0) || QUAN_RE.test(t2);
      const t = strip(String(text || "").slice(0, 1500));
      if (hit(t)) return !hcm(t);
      if (regionOf(text)) return false;
      const g = strip(groupName || "");
      return hit(g) && !hcm(g);
    }
    function extractRegion(text, groupName = "") {
      const r = regionOf(text);
      if (r) return r;
      const g = strip(groupName || "");
      const h = HCM_RE.some((re) => firstHit(re, g) >= 0), k = KHAC_RE.some((re) => firstHit(re, g) >= 0);
      return h && !k ? "HCM" : k && !h ? "KHAC" : "";
    }
    var ANON_RE = new RegExp("^(?:[A-Z][a-z]+){2,4}\\d{2,5}$|^[\\p{L}_]+_\\p{L}+\\d{3,5}$|^(th\xE0nh vi\xEAn \u1EA9n danh|ng\u01B0\u1EDDi tham gia \u1EA9n danh|anonymous member|anonymous participant)", "iu");
    function isAnonName(name) {
      return ANON_RE.test(String(name || "").trim());
    }
    function cleanAuthor(author, text, groupNames = []) {
      const a = String(author || "").replace(/\s+/g, " ").trim();
      if (!a) return "";
      const ka = strip(a).replace(/[^a-z0-9]+/g, ""), kt = strip(text).replace(/[^a-z0-9]+/g, "");
      if (ka.length >= 10 && kt.startsWith(ka.slice(0, Math.min(ka.length, 40)))) return "";
      if (a.split(" ").length > 7) return "";
      if (groupNames.some((g) => g && strip(g) === strip(a))) return "";
      if (/^(mua bán|chợ|hội|cộng đồng|group|nhóm)\b/i.test(strip(a)) || /\b(cues? fans?|viet ?nam|vietnam|toàn quốc|toan quoc)\b/i.test(strip(a))) return "";
      return a.slice(0, 80);
    }
    function textKey(s) {
      return strip(s).replace(/[^a-z0-9]+/g, "").slice(0, 60);
    }
    function findKey(root, key, maxDepth, pred) {
      const q = [[root, 0]];
      let n = 0;
      while (q.length && n++ < 4e3) {
        const [o, d] = q.shift();
        if (!o || typeof o !== "object") continue;
        if (!Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, key) && (!pred || pred(o[key]))) return o[key];
        if (d >= maxDepth) continue;
        for (const k in o) {
          const v = o[k];
          if (v && typeof v === "object") q.push([v, d + 1]);
        }
      }
      return void 0;
    }
    function storyInfo(o) {
      const url = [o.url, o.permalink_url, o.wwwURL].find((u) => typeof u === "string" && /facebook\.com\//.test(u)) || "";
      const r = url ? postIdFromHref(url) : null;
      let groupId = r && r.groupId || (url.match(/\/groups\/([^/?#]+)/) || [])[1] || "";
      if (!groupId) {
        const g = findKey(o, "to", 4, (v) => v && v.__typename === "Group" && v.id) || findKey(o, "target_group", 4, (v) => v && v.id);
        if (g) groupId = String(g.id);
      }
      const msg = findKey(o, "message", 7, (v) => v && typeof v === "object" && typeof v.text === "string");
      const actors = findKey(o, "actors", 7, (v) => Array.isArray(v) && v[0] && typeof v[0].name === "string");
      const a = actors ? actors[0] : null;
      const ct = findKey(o, "creation_time", 9, (v) => typeof v === "number" && v > 14e8);
      const ad = !!findKey(o, "sponsored_data", 5, (v) => v && typeof v === "object");
      if (!msg && !url) return null;
      const text = msg ? msg.text : "";
      return {
        postId: String(o.post_id),
        groupId,
        url: r && r.how === "link" ? r.url || url : "",
        text,
        ad,
        author: a ? a.name : "",
        authorId: a && /^\d{5,}$/.test(String(a.id || "")) ? String(a.id) : "",
        anon: !!(a && (/anonym/i.test(a.__typename || "") || isAnonName(a.name))),
        createdAt: ct ? ct * 1e3 : null,
        key: textKey(text)
      };
    }
    function parseFbPayload(raw) {
      const s = String(raw || "").replace(/^\s*for\s*\(;;\);/, "");
      const objs = [];
      for (const line of s.split(/\r?\n/)) {
        const l = line.trim();
        if (l[0] === "{" || l[0] === "[") {
          try {
            objs.push(JSON.parse(l));
          } catch {
          }
        }
      }
      if (!objs.length && s.trim()[0] === "{") {
        try {
          objs.push(JSON.parse(s));
        } catch {
        }
      }
      if (/<script/i.test(s)) {
        const re = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
        let m;
        while (m = re.exec(s)) {
          if (m[1].includes("post_id")) {
            try {
              objs.push(JSON.parse(m[1]));
            } catch {
            }
          }
        }
      }
      const out = [], seen = /* @__PURE__ */ new Set();
      const walk = (o, d) => {
        if (!o || typeof o !== "object" || d > 120) return;
        if (Array.isArray(o)) {
          for (const x of o) walk(x, d + 1);
          return;
        }
        if ((typeof o.post_id === "string" || typeof o.post_id === "number") && /^\d{6,}$/.test(String(o.post_id)) && !seen.has(String(o.post_id))) {
          const st = storyInfo(o);
          if (st) {
            seen.add(st.postId);
            out.push(st);
          }
        }
        for (const k in o) {
          const v = o[k];
          if (v && typeof v === "object") walk(v, d + 1);
        }
      };
      for (const o of objs) walk(o, 0);
      return out;
    }
    var StoryIndex = class {
      constructor(max = 3e3) {
        this.max = max;
        this.byKey = /* @__PURE__ */ new Map();
        this.list = [];
      }
      add(stories) {
        for (const s of stories) {
          if (!s.text || s.key.length < 8) continue;
          const k = s.key.slice(0, 40);
          const old = this.byKey.get(k);
          if (old && (old.url || !s.url) && old.groupId) continue;
          this.byKey.set(k, s);
          this.list.push(s);
          if (this.list.length > this.max) {
            const x = this.list.shift();
            if (this.byKey.get(x.key.slice(0, 40)) === x) this.byKey.delete(x.key.slice(0, 40));
          }
        }
      }
      match(text) {
        const k = textKey(text);
        if (k.length < 8) return null;
        const hit = this.byKey.get(k.slice(0, 40)) || (k.length < 40 ? [...this.byKey.values()].find((s) => s.key === k) : null);
        if (hit) return hit;
        const A = shingles(String(text).slice(0, 200));
        let best = null, bs = 0;
        for (let i = this.list.length - 1; i >= 0 && i > this.list.length - 600; i--) {
          const sc = similarity(A, shingles(this.list[i].text.slice(0, 200)));
          if (sc > bs) {
            bs = sc;
            best = this.list[i];
          }
        }
        return bs >= 0.6 ? best : null;
      }
      get size() {
        return this.byKey.size;
      }
    };
    function searchLink(groupId, text) {
      const q = String(text || "").replace(/\s+/g, " ").trim().split(" ").slice(0, 7).join(" ");
      return groupId && q ? `https://www.facebook.com/groups/${groupId}/search/?q=${encodeURIComponent(q)}` : "";
    }
    function shingles(s, n = 3) {
      const w = strip(s).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
      const out = /* @__PURE__ */ new Set();
      if (w.length < n) {
        if (w.length) out.add(w.join(" "));
        return out;
      }
      for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
      return out;
    }
    function similarity(a, b) {
      const A = a instanceof Set ? a : shingles(a), B = b instanceof Set ? b : shingles(b);
      if (!A.size || !B.size) return 0;
      let inter = 0;
      for (const x of A) if (B.has(x)) inter++;
      return inter / (A.size + B.size - inter);
    }
    function hash(s) {
      let h1 = 2166136261, h2 = 461845907;
      const str = String(s);
      for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ c, 2246822519) ^ h2 >>> 13;
      }
      return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
    }
    function parseRelTime(s, now = Date.now()) {
      const t = strip(s || "").replace(/\s+/g, " ").trim();
      if (!t) return null;
      const min = 6e4, hr = 36e5, day = 864e5;
      let m;
      if (/(vua xong|just now|bay gio)/.test(t)) return now;
      if (m = t.match(/(\d+)\s*(phut|p\b|min|m\b)/)) return now - m[1] * min;
      if (m = t.match(/(\d+)\s*(gio|h\b|hr|hour)/)) return now - m[1] * hr;
      if (/hom qua|yesterday/.test(t)) return now - day;
      if (m = t.match(/(\d+)\s*(ngay|d\b|day)/)) return now - m[1] * day;
      if (m = t.match(/(\d+)\s*(tuan|w\b|week)/)) return now - m[1] * 7 * day;
      if ((m = t.match(/(\d{1,2})\s*thang\s*(\d{1,2})(?:,?\s*(\d{4}))?/)) || (m = t.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/))) {
        const y = m[3] ? +m[3] : new Date(now).getFullYear();
        const d = new Date(y, +m[2] - 1, +m[1], 12).getTime();
        return d > now + day ? new Date(y - 1, +m[2] - 1, +m[1], 12).getTime() : d;
      }
      return null;
    }
    function postIdFromHref(href) {
      if (!href) return null;
      let m;
      if (m = href.match(/[?&]set=(?:gm|pcb)\.(\d{6,})/)) return { postId: m[1], how: "anh" };
      if (m = href.match(/\/groups\/([^/?#]+)\/(?:posts|permalink)\/(\d{6,})/)) return { postId: m[2], groupId: m[1], how: "link" };
      if (m = href.match(/[?&]multi_permalinks=(\d{6,})/)) return { postId: m[1], how: "link" };
      if (m = href.match(/[?&]story_fbid=((?:pfbid)?\w{6,})/)) return { postId: m[1], how: "link", url: href };
      if (m = href.match(/facebook\.com\/(?!groups\/)([\w.\-]+)\/posts\/((?:pfbid)?\w{6,})/)) return { postId: m[2], how: "link", profile: m[1], url: `https://www.facebook.com/${m[1]}/posts/${m[2]}/` };
      return null;
    }
    function groupIdFromHref(href) {
      const m = String(href || "").match(/facebook\.com\/groups\/([^/?#]+)\/?(?:[?#]|$)/) || String(href || "").match(/^\/groups\/([^/?#]+)\/?(?:[?#]|$)/);
      return m && !["feed", "discover", "joins", "create"].includes(m[1]) ? m[1] : null;
    }
    function buildLink(groupId, postId) {
      return groupId && postId ? `https://www.facebook.com/groups/${groupId}/posts/${postId}/` : "";
    }
    module2.exports = {
      cueRelevant,
      cueScore,
      classifyComment,
      lower,
      strip,
      accentRatio,
      classify,
      extractPrice,
      compileDict,
      compileTaxonomy,
      extractProduct,
      CATS,
      catGroup,
      extractRegion,
      regionOf,
      isHN,
      budgetOf,
      BRAND_GROUPS,
      BRAND_SPELL,
      groupOf,
      kwRe,
      hasKw,
      brandsIn,
      SKIP_CATS,
      skipCatsOf,
      isAnonName,
      aiGuard,
      cleanAuthor,
      textKey,
      parseFbPayload,
      StoryIndex,
      searchLink,
      shingles,
      similarity,
      hash,
      parseRelTime,
      postIdFromHref,
      groupIdFromHref,
      buildLink,
      RAW_RULES
    };
  }
});

// showroom/demand.js
var require_demand = __commonJS({
  "showroom/demand.js"(exports2, module2) {
    "use strict";
    var { parseQuery, recommend } = require_advisor();
    var { fold } = require_catalog_tools();
    function summarizeDemand(db, available, held) {
      const products = available ? [...available.values()] : [];
      const reserved = new Set(held);
      const stock = products.filter((p) => !reserved.has(p.code));
      const contacts = /* @__PURE__ */ new Set();
      const groups = /* @__PURE__ */ new Map();
      const cache = /* @__PURE__ */ new Map();
      const waiting = /* @__PURE__ */ new Set();
      const rows = db.prepare(
        "SELECT r.id,r.contactKey,r.kind,r.code,r.message,r.budget,h.query AS reference,a.code AS target FROM requests r LEFT JOIN huntReferences h ON h.request=r.id LEFT JOIN alertTargets a ON a.request=r.id WHERE r.kind IN ('hunt','alert') AND r.status IN ('new','reviewing','confirmed') ORDER BY r.createdAt DESC,r.rowid DESC"
      );
      function add(dimension, label, row, budget, candidates, needsStock) {
        if (!label) return;
        const key = dimension + ":" + fold(label);
        if (!groups.has(key)) groups.set(key, {
          dimension,
          label,
          people: /* @__PURE__ */ new Set(),
          gaps: /* @__PURE__ */ new Set(),
          examples: [],
          codes: /* @__PURE__ */ new Set(),
          minBudget: null,
          maxBudget: null
        });
        const group = groups.get(key);
        if (!group.people.has(row.contactKey) && group.examples.length < 3) group.examples.push(row.id);
        group.people.add(row.contactKey);
        if (needsStock) group.gaps.add(row.contactKey);
        if (budget) {
          group.minBudget = Math.min(group.minBudget ?? budget, budget);
          group.maxBudget = Math.max(group.maxBudget ?? budget, budget);
        }
        for (const p of candidates) if (group.codes.size < 3) group.codes.add(p.code);
      }
      for (const row of rows.iterate()) {
        contacts.add(row.contactKey);
        const alert = row.kind === "alert";
        const source = row.target || row.code;
        const item = (!alert || row.target) && available?.get(source);
        const query = alert ? "" : row.reference ? row.reference + " " + row.message.replace(/#K?\d+\b/gi, "") : row.message;
        const key = JSON.stringify([query, source, row.budget, alert, !!row.target]);
        if (!cache.has(key)) {
          const criteria = parseQuery(query, products);
          const max = Math.min(row.budget || Infinity, criteria.max || Infinity);
          const budget2 = Number.isFinite(max) ? max : null;
          const code2 = source || criteria.code;
          const product = item || !alert && available?.get(code2);
          const fields = product && !row.reference ? parseQuery(
            [product.type, product.brand, product.name].filter(Boolean).join(" "),
            products
          ) : null;
          const brands2 = criteria.brands.length ? criteria.brands : fields?.brands || [];
          const model2 = (criteria.model || fields?.model || "").toUpperCase();
          const type2 = criteria.type || fields?.type || "";
          const topic2 = [type2, brands2.join(" / "), model2, criteria.material, criteria.joint].filter(Boolean).join(" \xB7 ");
          const specific = !!(code2 || topic2);
          let candidates2 = [];
          if (!alert && available && specific && !criteria.unknownJoint) {
            const options = stock.filter((p) => !budget2 || p.displayPrice && p.displayPrice <= budget2);
            if (code2 && !row.reference) {
              const exact = options.filter((p) => p.code === code2);
              const explicit = criteria.type || criteria.brands.length || criteria.model || criteria.material || criteria.joint || criteria.min || criteria.max || criteria.weightG || criteria.tipMm || criteria.condition;
              candidates2 = explicit ? recommend(exact, query).results : exact;
            } else candidates2 = recommend(options, query).results;
          }
          const needsStock2 = !!available && !alert && specific && !criteria.unknownJoint && !candidates2.length;
          cache.set(key, { code: code2, brands: brands2, model: model2, type: type2, topic: topic2, budget: budget2, candidates: candidates2, needsStock: needsStock2 });
        }
        const { code, brands, model, type, topic, budget, candidates, needsStock } = cache.get(key);
        if (needsStock) waiting.add(row.contactKey);
        const record = (dimension, label) => add(dimension, label, row, budget, candidates, needsStock);
        record("topic", topic || (code ? "#" + code : "C\u1EA7n h\u1ECFi th\xEAm th\xF4ng s\u1ED1"));
        if (code) record("code", "#" + code);
        for (const brand of brands) record("brand", brand);
        record("model", model);
        record("type", type);
      }
      const topics = [...groups.values()].map((group) => ({
        dimension: group.dimension,
        label: group.label,
        count: group.people.size,
        waiting: group.gaps.size,
        minBudget: group.minBudget,
        maxBudget: group.maxBudget,
        examples: group.examples,
        codes: [...group.codes]
      })).sort((a, b) => b.waiting - a.waiting || b.count - a.count || a.label.localeCompare(b.label, "vi"));
      return { count: contacts.size, waiting: waiting.size, hasCatalog: !!available, topics };
    }
    module2.exports = { summarizeDemand };
  }
});

// showroom/store.js
var require_store = __commonJS({
  "showroom/store.js"(exports2, module2) {
    "use strict";
    var path = require("node:path");
    var { DatabaseSync } = require("node:sqlite");
    var { randomUUID, createHash, createHmac } = require("node:crypto");
    var { Signals } = require_signals();
    var { strip } = require_core();
    var { HttpError, transitions } = require_validation();
    var day = 864e5;
    var hash = (value) => createHash("sha256").update(value).digest("hex");
    var active = "status IN ('new', 'reviewing', 'confirmed', 'shipping')";
    var fields = `id, kind, code, name, contact, message, budget, asking, appointment,
  status, reply, photoCount, createdAt, updatedAt, expiresAt`;
    var missing = () => new HttpError(404, "Kh\xF4ng t\xECm th\u1EA5y y\xEAu c\u1EA7u n\xE0y.");
    function trackingToken(requestId, id) {
      return createHmac("sha256", requestId).update(id).digest("base64url");
    }
    function publicStatus(row) {
      const { id, kind, code, status, createdAt, updatedAt, expiresAt, reply } = row;
      return { id, kind, code, status, createdAt, updatedAt, expiresAt, reply };
    }
    function contactKey(contact) {
      const compact = contact.trim().toLowerCase().replace(/[\s().-]/g, "");
      if (/^(?:\+84|0)\d{9,10}$/.test(compact)) return compact.replace(/^\+84/, "0");
      return contact.trim().toLowerCase();
    }
    function replaced(unit, listing) {
      return unit?.length === 32 && !!listing?.unitKey && unit !== listing.unitKey;
    }
    function migrateHolds(db) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (!db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name='holdUnit'").get()) {
          db.exec(`
        ALTER TABLE requests ADD COLUMN holdUnit TEXT;
        ALTER TABLE awaitingCatalog ADD COLUMN holdUnit TEXT;
        UPDATE requests SET holdUnit = (
          SELECT identity FROM currentListings WHERE code=requests.code AND firstSeen<=requests.createdAt
        ) WHERE kind='hold' AND ${active};
        UPDATE awaitingCatalog SET holdUnit = (
          SELECT identity FROM currentListings WHERE code=awaitingCatalog.code AND firstSeen<=(
            SELECT max(createdAt) FROM requests
            WHERE kind='hold' AND status='completed' AND code=awaitingCatalog.code
          )
        );
        DROP INDEX IF EXISTS oneHold;
      `);
        }
        db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS oneHold ON requests(code,holdUnit)
      WHERE kind='hold' AND ${active}`);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    var RequestStore = class {
      constructor(dataDir, catalog, now) {
        this.catalog = catalog;
        this.now = now;
        this.db = new DatabaseSync(path.join(dataDir, "showroom.sqlite"));
        this.db.exec(`
      PRAGMA busy_timeout=1500;
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY, requestHash TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
        tokenHash TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL,
        name TEXT NOT NULL, contact TEXT NOT NULL, contactKey TEXT NOT NULL, message TEXT NOT NULL,
        budget INTEGER, asking INTEGER, appointment TEXT NOT NULL, search TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new', reply TEXT NOT NULL DEFAULT '', photoCount INTEGER NOT NULL,
        createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, expiresAt INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS recent ON requests(createdAt DESC);
      CREATE INDEX IF NOT EXISTS expiry ON requests(expiresAt) WHERE expiresAt IS NOT NULL;
      CREATE INDEX IF NOT EXISTS perContact ON requests(contactKey, createdAt);
      CREATE TABLE IF NOT EXISTS photos (
        id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, photo BLOB NOT NULL, PRIMARY KEY(id, position)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS holdReceipts (
        request TEXT PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
        name TEXT NOT NULL, price INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS awaitingCatalog (code TEXT PRIMARY KEY) STRICT;
    `);
        this.signals = new Signals(this.db);
        migrateHolds(this.db);
        this.cleanup();
      }
      // Lấy giờ, đọc bản catalog hiện hành, thu hồi lượt hết hạn và ghi lượt mới
      // trong cùng khóa ghi. Không giữ khóa trong lúc nhận mạng hoặc nén ảnh.
      transaction(callback) {
        const db = this.db;
        db.exec("BEGIN IMMEDIATE");
        try {
          const at = this.now();
          const snapshot = this.catalog();
          const available = snapshot?.available;
          db.prepare(`UPDATE requests SET status='expired', updatedAt=max(updatedAt+1, ?)
        WHERE expiresAt <= ? AND status IN ('new','reviewing','confirmed')`).run(at, at);
          if (available) {
            if (snapshot !== this.observed) this.signals.observe(available, at);
            const pending = db.prepare(`SELECT id, code, holdUnit FROM requests
          WHERE kind='hold' AND status IN ('new','reviewing')`).all();
            for (const row of pending) {
              if (!available.has(row.code) || replaced(row.holdUnit, available.get(row.code))) {
                db.prepare(`UPDATE requests SET status='expired', expiresAt=?, updatedAt=max(updatedAt+1, ?) WHERE id=?`).run(at, at, row.id);
              }
            }
            for (const { code, holdUnit } of db.prepare("SELECT code, holdUnit FROM awaitingCatalog").all()) {
              if (!available.has(code) || replaced(holdUnit, available.get(code))) {
                db.prepare("DELETE FROM awaitingCatalog WHERE code=?").run(code);
              }
            }
          }
          const result = callback(at, available, snapshot?.references);
          db.exec("COMMIT");
          this.observed = snapshot;
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
      observeCatalog() {
        if (this.observed !== this.catalog()) this.transaction(() => {
        });
      }
      history(code, unit) {
        const data = this.transaction((at, available) => {
          if (unit && available?.has(code) && available.get(code).unitKey !== unit) {
            throw new HttpError(409, "M\xE3 n\xE0y \u0111\xE3 \u0111\u1ED5i c\xE2y. H\xE3y t\u1EA3i l\u1EA1i trang.");
          }
          return this.signals.history(code, available, at);
        });
        if (!data) throw new HttpError(404, "S\u1EA3n ph\u1EA9m hi\u1EC7n kh\xF4ng c\xF3 trong kho.");
        return data;
      }
      cleanup() {
        this.transaction((at) => {
          this.signals.purge(at);
          this.db.prepare(`UPDATE requests SET status='expired', updatedAt=?
        WHERE updatedAt <= ? AND status IN ('new','reviewing','confirmed')`).run(at, at - 180 * day);
          this.db.prepare(`DELETE FROM requests WHERE updatedAt <= ?
        AND status IN ('expired','completed','cancelled')`).run(at - 90 * day);
        });
      }
      held(available) {
        const rows = this.db.prepare(`SELECT code, holdUnit FROM requests WHERE kind='hold' AND ` + active + " UNION SELECT code, holdUnit FROM awaitingCatalog ORDER BY code").all();
        const codes = /* @__PURE__ */ new Set();
        for (const { code, holdUnit } of rows) {
          if (!available || available.has(code) && !replaced(holdUnit, available.get(code))) codes.add(code);
        }
        return [...codes];
      }
      status() {
        return this.transaction((at, available) => {
          if (!available) throw new HttpError(503, "Kho \u0111ang c\u1EADp nh\u1EADt. H\xE3y th\u1EED l\u1EA1i sau \xEDt ph\xFAt.");
          return { ok: true, held: this.held(available) };
        });
      }
      create(requestId, data, photos, originals) {
        const requestHash = hash(requestId);
        const fingerprint = hash(JSON.stringify([data, originals.map(hash)]));
        const key = contactKey(data.contact);
        return this.transaction((at, available, references) => {
          const prior = this.db.prepare("SELECT " + fields + ", fingerprint FROM requests WHERE requestHash=?").get(requestHash);
          if (prior) {
            if (prior.fingerprint !== fingerprint) throw new HttpError(409, "M\xE3 g\u1EEDi \u0111\xE3 d\xF9ng cho n\u1ED9i dung kh\xE1c.");
            return { created: false, body: { ...publicStatus(prior), token: trackingToken(requestId, prior.id) } };
          }
          if (data.appointment && Date.parse(data.appointment) <= at) {
            throw new HttpError(400, "H\xE3y ch\u1ECDn gi\u1EDD h\u1EB9n \u1EDF t\u01B0\u01A1ng lai.");
          }
          let holdUnit = null;
          if (data.kind === "hold") {
            if (!available) throw new HttpError(503, "Ch\u01B0a ki\u1EC3m tra \u0111\u01B0\u1EE3c kho \u0111\u1EC3 gi\u1EEF h\xE0ng.");
            if (!available.has(data.code)) throw new HttpError(409, "C\xE2y n\xE0y \u0111\xE3 b\xE1n ho\u1EB7c ng\u1EEBng b\xE1n.");
            const listing = available.get(data.code);
            if (data.expectedUnit !== void 0 && data.expectedUnit !== listing.unitKey) {
              throw new HttpError(409, "M\xE3 n\xE0y \u0111\xE3 \u0111\u1ED5i c\xE2y. H\xE3y t\u1EA3i l\u1EA1i tr\u01B0\u1EDBc khi gi\u1EEF.");
            }
            if (data.expectedPrice !== void 0 && data.expectedPrice !== listing.displayPrice) {
              throw new HttpError(409, "Gi\xE1 c\xE2y v\u1EEBa thay \u0111\u1ED5i. H\xE3y t\u1EA3i l\u1EA1i tr\u01B0\u1EDBc khi gi\u1EEF.");
            }
            holdUnit = listing.unitKey || listing.identity;
            if (this.held(available).includes(data.code)) throw new HttpError(409, "C\xE2y n\xE0y \u0111\xE3 c\xF3 ng\u01B0\u1EDDi gi\u1EEF.");
          }
          const { count } = this.db.prepare("SELECT count(*) count FROM requests WHERE contactKey=? AND createdAt>?").get(key, at - 6e5);
          if (count >= 8) throw new HttpError(429, "\u0110\xE3 nh\u1EADn nhi\u1EC1u y\xEAu c\u1EA7u. H\xE3y th\u1EED l\u1EA1i sau 10 ph\xFAt.");
          const id = randomUUID();
          const token = trackingToken(requestId, id);
          const search = strip([data.code, data.name, data.contact, data.message].join(" "));
          const expiry = data.kind === "hold" ? at + 30 * 6e4 : null;
          this.db.prepare(`INSERT INTO requests (id,requestHash,fingerprint,tokenHash,kind,code,name,contact,
        contactKey,message,budget,asking,appointment,search,photoCount,createdAt,updatedAt,expiresAt,holdUnit)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
            id,
            requestHash,
            fingerprint,
            hash(token),
            data.kind,
            data.code,
            data.name,
            data.contact,
            key,
            data.message,
            data.budget,
            data.asking,
            data.appointment,
            search,
            photos.length,
            at,
            at,
            expiry,
            holdUnit
          );
          if (data.kind === "hold") {
            const { name, displayPrice } = available.get(data.code);
            this.db.prepare("INSERT INTO holdReceipts VALUES (?,?,?)").run(id, name, displayPrice);
          }
          if (data.kind === "alert") this.signals.watch(id, data, available, this.held(available));
          if (data.kind === "hunt") this.signals.rememberReference(id, data, references);
          for (const [i, photo] of photos.entries()) {
            this.db.prepare("INSERT INTO photos VALUES (?,?,?)").run(id, i, photo);
          }
          return { created: true, body: { ...publicStatus(this.get(id)), token } };
        });
      }
      withMatches(row, available, result) {
        if (row.kind !== "hunt" && row.kind !== "alert") return result;
        const matches = this.signals.matches(row, available, this.held(available));
        return matches.length ? { ...result, matches } : result;
      }
      // Chỉ trả dữ liệu lúc giữ cho Radar, tránh gán giá mới cho yêu cầu cũ.
      adminDetail(row, available) {
        if (row.kind !== "hold") return this.withMatches(row, available, row);
        const receipt = this.db.prepare(`SELECT h.name,h.price,r.holdUnit
      FROM holdReceipts h JOIN requests r ON r.id=h.request WHERE h.request=?`).get(row.id);
        if (!receipt) return { ...row, hold: { state: "unknown" } };
        const { name, price, holdUnit } = receipt;
        const current = available?.get(row.code);
        const hold = { name, price, state: "unknown" };
        if (available && !current) hold.state = "removed";
        if (replaced(holdUnit, current)) hold.state = "replaced";
        if (current && holdUnit === current.identity) {
          hold.state = "same";
          hold.currentPrice = current.displayPrice;
        }
        return { ...row, hold };
      }
      detail(id) {
        return this.transaction((at, available) => this.adminDetail(this.get(id), available));
      }
      track(token, cancel = false) {
        return this.transaction((at, available) => {
          const row = this.db.prepare("SELECT " + fields + " FROM requests WHERE tokenHash=?").get(hash(token));
          if (!row) throw missing();
          if (!cancel || row.status === "cancelled") return this.withMatches(row, available, publicStatus(row));
          const subscribed = row.status === "confirmed" && ["alert", "hunt"].includes(row.kind);
          if (!subscribed && !["new", "reviewing"].includes(row.status)) {
            throw new HttpError(409, "H\xE3y li\xEAn h\u1EC7 LC Cues \u0111\u1EC3 thay \u0111\u1ED5i y\xEAu c\u1EA7u \u0111\xE3 ch\u1ED1t.");
          }
          this.db.prepare(`UPDATE requests SET status='cancelled', updatedAt=max(updatedAt+1, ?),
        expiresAt=NULL WHERE id=?`).run(at, row.id);
          return publicStatus(this.get(row.id));
        });
      }
      get(id) {
        const row = this.db.prepare("SELECT " + fields + " FROM requests WHERE id=?").get(id);
        if (!row) throw missing();
        return row;
      }
      photo(id, position) {
        const row = this.db.prepare("SELECT photo FROM photos WHERE id=? AND position=?").get(id, position);
        if (!row) throw new HttpError(404, "Kh\xF4ng t\xECm th\u1EA5y \u1EA3nh.");
        return row.photo;
      }
      list({ kind, status, code, query, limit, offset }) {
        const conditions = [], args = [];
        if (status === "active") conditions.push(active);
        for (const [key, value] of Object.entries({ kind, status: status === "active" ? "" : status, code })) {
          if (!value) continue;
          conditions.push(key + "=?");
          args.push(value);
        }
        if (query) {
          conditions.push("instr(search, ?) > 0");
          args.push(strip(query));
        }
        const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
        const { total } = this.db.prepare("SELECT count(*) total FROM requests" + where).get(...args);
        const items = this.db.prepare("SELECT " + fields + " FROM requests" + where + " ORDER BY createdAt DESC, rowid DESC LIMIT ? OFFSET ?").all(...args, limit, offset);
        return { items, total, limit, offset };
      }
      update(id, input) {
        return this.transaction((at, available) => {
          const row = this.get(id);
          if (input.updatedAt !== void 0 && input.updatedAt !== row.updatedAt) {
            throw new HttpError(409, "Y\xEAu c\u1EA7u v\u1EEBa thay \u0111\u1ED5i. H\xE3y t\u1EA3i l\u1EA1i tr\u01B0\u1EDBc khi s\u1EEDa.");
          }
          const status = input.status ?? row.status;
          const reply = input.reply ?? row.reply;
          if (row.status === status && row.reply === reply) return this.adminDetail(row, available);
          if (status !== row.status && !transitions[row.status].includes(status)) {
            throw new HttpError(409, "Kh\xF4ng th\u1EC3 chuy\u1EC3n sang tr\u1EA1ng th\xE1i n\xE0y. H\xE3y t\u1EA3i l\u1EA1i y\xEAu c\u1EA7u.");
          }
          let expiresAt = row.expiresAt;
          if (row.kind === "hold" && row.status !== status) {
            const { holdUnit } = this.db.prepare("SELECT holdUnit FROM requests WHERE id=?").get(id);
            const listing = available?.get(row.code);
            const needsCheck = row.status !== "shipping" && status !== "cancelled";
            if (needsCheck) {
              if (!available) throw new HttpError(503, "Ch\u01B0a ki\u1EC3m tra \u0111\u01B0\u1EE3c kho \u0111\u1EC3 x\xE1c nh\u1EADn.");
              if (!listing && row.status !== "confirmed") throw new HttpError(409, "M\xE3 \u0111\xE3 ng\u1EEBng b\xE1n.");
              if (!holdUnit || listing && holdUnit !== (listing.unitKey || listing.identity)) {
                throw new HttpError(409, "Ch\u01B0a kh\u1EDBp \u0111\xFAng c\xE2y \u0111\u01B0\u1EE3c gi\u1EEF. H\xE3y ki\u1EC3m tra l\u1EA1i y\xEAu c\u1EA7u.");
              }
            }
            if (status === "confirmed") {
              expiresAt = at + day;
            }
            if (["shipping", "completed", "cancelled"].includes(status)) expiresAt = null;
            if (status === "completed" && (!available || listing && !replaced(holdUnit, listing))) {
              this.db.prepare("INSERT OR IGNORE INTO awaitingCatalog (code,holdUnit) VALUES (?,?)").run(row.code, holdUnit);
            }
          }
          this.db.prepare(`UPDATE requests SET status=?, reply=?, updatedAt=max(updatedAt+1, ?),
        expiresAt=? WHERE id=?`).run(status, reply, at, expiresAt, id);
          return this.adminDetail(this.get(id), available);
        });
      }
      remove(id) {
        return this.transaction(() => {
          if (transitions[this.get(id).status].length) {
            throw new HttpError(409, "H\xE3y k\u1EBFt th\xFAc y\xEAu c\u1EA7u tr\u01B0\u1EDBc khi x\xF3a.");
          }
          this.db.prepare("DELETE FROM requests WHERE id=?").run(id);
          return { ok: true };
        });
      }
      stats(available) {
        const byKind = {}, byStatus = {};
        let total = 0, open = 0;
        for (const { kind, status, count } of this.db.prepare(
          "SELECT kind,status,count(*) count FROM requests GROUP BY kind,status"
        ).all()) {
          byKind[kind] = (byKind[kind] || 0) + count;
          byStatus[status] = (byStatus[status] || 0) + count;
          total += count;
          if (transitions[status].length) open += count;
        }
        const demand = this.db.prepare(`SELECT code, count(DISTINCT contactKey) count,
      min(budget) minBudget, max(budget) maxBudget FROM requests
      WHERE kind IN ('hunt','alert') AND code<>'' AND ` + active + `
      GROUP BY code ORDER BY count DESC, code LIMIT 30`).all();
        const held = this.held(available);
        const { summarizeDemand } = require_demand();
        const { revision } = this.db.prepare(
          "SELECT total_changes() || ':' || data_version AS revision FROM pragma_data_version"
        ).get();
        const cache = this.demandCache;
        if (!cache || cache.revision !== revision || cache.catalog !== available) {
          this.demandCache = { catalog: available, revision, report: summarizeDemand(this.db, available, held) };
        }
        return { total, active: open, held: held.length, byKind, byStatus, demand, overview: this.demandCache.report };
      }
      close() {
        this.db.close();
      }
    };
    module2.exports = { RequestStore };
  }
});

// showroom/public.js
var require_public = __commonJS({
  "showroom/public.js"(exports2, module2) {
    "use strict";
    var fs = require("node:fs");
    var path = require("node:path");
    var { pipeline } = require("node:stream/promises");
    var { listing } = require_signals();
    var { HttpError } = require_validation();
    var contentTypes = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".txt": "text/plain; charset=utf-8",
      ".xml": "application/xml; charset=utf-8",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".png": "image/png",
      ".webp": "image/webp",
      ".ico": "image/x-icon",
      ".woff2": "font/woff2",
      ".mp4": "video/mp4"
    };
    var page = /^\/(?:p\/K?\d{1,9}|so-sanh\/[a-f0-9]{32})$/;
    var rootFile = /^\/(?:index\.html|favicon\.ico|catalog\.json|site\.json|robots\.txt|sitemap\.xml)$/;
    var asset = /^\/(?:assets|img|v)\/(?:[\w-]+\/)*[\w-]+\.(?:js|css|webp|png|jpe?g|mp4|woff2|ico|json)$/;
    var absent = () => new HttpError(404, "Kh\xF4ng c\xF3 trang n\xE0y.");
    function within(root, child) {
      const relative = path.relative(root, child);
      return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
    }
    function catalogReader(root) {
      const filename = path.join(root, "catalog.json");
      let cache;
      return () => {
        try {
          const real = fs.realpathSync(filename);
          if (!within(root, real)) return null;
          const info = fs.statSync(real, { bigint: true });
          if (!info.isFile() || info.size > 16 * 1024 * 1024) return null;
          const version = [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
          if (cache?.version === version) return cache;
          const { products, sold = [] } = JSON.parse(fs.readFileSync(real, "utf8"));
          if (!Array.isArray(products) || !Array.isArray(sold)) return null;
          const validCode = (code) => typeof code === "string" && /^K?\d{1,9}$/.test(code);
          const seen = /* @__PURE__ */ new Set();
          const available = /* @__PURE__ */ new Map();
          const references = /* @__PURE__ */ new Map();
          for (const p of sold) {
            if (!validCode(p?.code) || seen.has(p.code)) return null;
            seen.add(p.code);
            if (!p.hidden && !p.prefs?.hidden) references.set(p.code, { name: p.name, brand: p.brand, type: p.type });
          }
          for (const p of products) {
            if (!validCode(p?.code) || seen.has(p.code) || !["ban", "daban"].includes(p.status)) return null;
            seen.add(p.code);
            if (p.status === "ban" && !p.sold && !p.hidden && !p.prefs?.hidden) available.set(p.code, listing(p));
          }
          cache = { version, available, references };
          return cache;
        } catch {
          return null;
        }
      };
    }
    function byteRange(header, size) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(header);
      if (!match || !match[1] && !match[2]) return null;
      const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      return start <= end ? { start, end } : null;
    }
    async function servePublic(root, pathname, req, res) {
      if (!["GET", "HEAD"].includes(req.method)) throw new HttpError(405, "Ph\u01B0\u01A1ng th\u1EE9c kh\xF4ng h\u1EE3p l\u1EC7.");
      if (page.test(pathname)) {
        res.writeHead(308, { Location: pathname + "/" });
        return res.end();
      }
      const route = pathname.endsWith("/") ? pathname + "index.html" : pathname;
      if (!rootFile.test(route) && !asset.test(route) && !(route.endsWith("/index.html") && page.test(route.slice(0, -"/index.html".length)))) {
        throw absent();
      }
      const file = await fs.promises.realpath(path.join(root, route)).catch(() => "");
      if (!file || !within(root, file)) throw absent();
      const stream = await fs.promises.open(file, "r").catch(() => null);
      if (!stream) throw absent();
      try {
        const stat = await stream.stat();
        if (!stat.isFile()) throw absent();
        const suffix = path.extname(route);
        const privatePage = route.startsWith("/so-sanh/");
        const immutable = /^\/(?:img|v)\/[a-f0-9]{32,64}-/.test(route);
        res.setHeader("Content-Type", contentTypes[suffix]);
        res.setHeader("Cache-Control", privatePage ? "private, no-store" : immutable ? "public, max-age=2592000, immutable" : "no-cache");
        if (privatePage) res.setHeader("Referrer-Policy", "no-referrer");
        if (!privatePage) {
          const etag = '"' + [stat.ino, stat.size, stat.mtimeMs].join("-") + '"';
          res.setHeader("ETag", etag);
          if (req.headers["if-none-match"] === etag) {
            res.writeHead(304);
            return res.end();
          }
        }
        let range;
        if (suffix === ".mp4") {
          res.setHeader("Accept-Ranges", "bytes");
          if (req.headers.range) {
            range = byteRange(req.headers.range, stat.size);
            if (!range) {
              res.writeHead(416, { "Content-Range": "bytes */" + stat.size });
              return res.end();
            }
            res.setHeader("Content-Range", "bytes " + range.start + "-" + range.end + "/" + stat.size);
          }
        }
        res.writeHead(range ? 206 : 200, {
          "Content-Length": range ? range.end - range.start + 1 : stat.size
        });
        if (req.method === "HEAD") return res.end();
        await pipeline(stream.createReadStream(range), res);
      } finally {
        await stream.close();
      }
    }
    module2.exports = { within, catalogReader, servePublic };
  }
});

// showroom/server.js
var require_server = __commonJS({
  "showroom/server.js"(exports2, module2) {
    "use strict";
    var fs = require("node:fs");
    var path = require("node:path");
    var http = require("node:http");
    var { isIP } = require("node:net");
    var { timingSafeEqual } = require("node:crypto");
    var { HttpError, requestFields, preparePhotos, changes, filters } = require_validation();
    var { RequestStore } = require_store();
    var { catalogReader, servePublic, within } = require_public();
    var prefix = "/api/showroom";
    var unauthenticated = () => new HttpError(401, "M\xE3 truy c\u1EADp kh\xF4ng h\u1EE3p l\u1EC7.");
    var notFound = () => new HttpError(404, "Kh\xF4ng t\xECm th\u1EA5y ch\u1EE9c n\u0103ng n\xE0y.");
    var busy = () => new HttpError(429, "\u0110ang c\xF3 nhi\u1EC1u y\xEAu c\u1EA7u. H\xE3y th\u1EED l\u1EA1i sau \xEDt ph\xFAt.");
    function json(res, data, status = 200) {
      const body = Buffer.from(JSON.stringify(data));
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length });
      res.end(body);
    }
    async function readJson(req, maxBytes) {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "") || req.headers["content-encoding"]) {
        throw new HttpError(415, "C\u1EA7n g\u1EEDi d\u1EEF li\u1EC7u d\u1EA1ng JSON.");
      }
      const oversized = new HttpError(413, "N\u1ED9i dung qu\xE1 l\u1EDBn. H\xE3y ch\u1ECDn \xEDt \u1EA3nh h\u01A1n.");
      const length = Number(req.headers["content-length"] || 0);
      const drainLimit = maxBytes + 1024 * 1024;
      if (length > drainLimit) throw oversized;
      const chunks = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > drainLimit) throw oversized;
        if (length <= maxBytes && size <= maxBytes) chunks.push(chunk);
      }
      if (size > maxBytes) throw oversized;
      try {
        const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
        if (data && typeof data === "object" && !Array.isArray(data)) return data;
      } catch {
      }
      throw new HttpError(400, "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c n\u1ED9i dung g\u1EEDi \u0111\u1EBFn.");
    }
    function requestIp(req, trustProxy) {
      const peer = req.socket.remoteAddress;
      if (trustProxy && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)) {
        const client = req.headers["x-forwarded-for"]?.split(",").at(-1).trim();
        if (isIP(client)) return client;
      }
      return peer;
    }
    function rateLimit(now) {
      const windows = /* @__PURE__ */ new Map();
      return (key, limit, duration = 6e4) => {
        const at = now();
        let current = windows.get(key);
        if (!current || current.until <= at) {
          if (windows.size >= 4096) {
            for (const [id, value] of windows) if (value.until <= at) windows.delete(id);
            if (windows.size >= 4096) throw busy();
          }
          current = { count: 0, until: at + duration };
          windows.set(key, current);
        }
        if (++current.count > limit) throw busy();
      };
    }
    async function admin(req, res, route, query, store) {
      if (route === "/admin/requests" && req.method === "GET") {
        const input = filters(query);
        return json(res, store.transaction(() => store.list(input)));
      }
      if (route === "/admin/catalog" && req.method === "GET") {
        const available = store.catalog()?.available;
        if (!available) throw new HttpError(503, "Kho \u0111ang c\u1EADp nh\u1EADt. Th\u1EED l\u1EA1i sau \xEDt ph\xFAt.");
        return json(res, {
          products: Array.from(available.values(), ({ code, name, unitKey, displayPrice }) => ({ code, name, unitKey, displayPrice }))
        });
      }
      if (route === "/admin/stats" && req.method === "GET") {
        return json(res, store.transaction((at, available) => store.stats(available)));
      }
      const match = /^\/admin\/requests\/([a-f0-9-]{36})(?:\/photos\/([0-3]))?$/.exec(route);
      if (!match) throw notFound();
      const [, id, index] = match;
      if (index !== void 0) {
        if (req.method !== "GET") throw notFound();
        const bytes = store.photo(id, Number(index));
        res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": bytes.length });
        return res.end(bytes);
      }
      if (req.method === "GET") return json(res, store.detail(id));
      if (req.method === "DELETE") return json(res, store.remove(id));
      if (req.method === "PATCH") {
        const input = changes(await readJson(req, 16 * 1024));
        return json(res, store.update(id, input));
      }
      throw notFound();
    }
    function api(store, adminToken, now, trustProxy) {
      const secret = Buffer.from(adminToken);
      const limit = rateLimit(now);
      let pending = 0;
      return async (req, res, url) => {
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        const origin = req.headers.origin;
        if (origin && origin !== "https://" + req.headers.host && origin !== "http://" + req.headers.host) {
          throw new HttpError(403, "H\xE3y g\u1EEDi y\xEAu c\u1EA7u t\u1EEB website LC Cues.");
        }
        const route = url.pathname.slice(prefix.length);
        const token = /^Bearer (.+)$/i.exec(req.headers.authorization || "")?.[1] || "";
        const ip = requestIp(req, trustProxy);
        if (route.startsWith("/admin/")) {
          const provided = Buffer.from(token);
          if (provided.length !== secret.length || !timingSafeEqual(secret, provided)) {
            limit("auth:" + ip, 30);
            throw unauthenticated();
          }
          return admin(req, res, route, url.searchParams, store);
        }
        limit("public:" + ip, 180);
        if (route === "/status" && req.method === "GET") return json(res, store.status());
        if (route === "/history" && req.method === "GET") {
          const code = url.searchParams.get("code");
          if (!/^K?\d{1,9}$/.test(code)) throw new HttpError(400, "M\xE3 s\u1EA3n ph\u1EA9m kh\xF4ng h\u1EE3p l\u1EC7.");
          const unit = url.searchParams.get("unit");
          if (unit !== null && !/^[a-f0-9]{32}$/.test(unit)) throw new HttpError(400, "Kh\xF3a c\xE2y kh\xF4ng h\u1EE3p l\u1EC7.");
          return json(res, store.history(code, unit));
        }
        if (route === "/requests" && req.method === "POST") {
          limit("send:" + ip, 20, 6e5);
          if (pending >= 8) throw busy();
          pending++;
          try {
            const body = await readJson(req, 6 * 1024 * 1024);
            const fields = requestFields(body);
            const photos = await preparePhotos(body.photos ?? []);
            const result = store.create(body.requestId.toLowerCase(), fields, photos, body.photos ?? []);
            return json(res, result.body, result.created ? 201 : 200);
          } finally {
            pending--;
          }
        }
        if (route === "/track" && req.method === "GET" || route === "/cancel" && req.method === "POST") {
          if (!/^[\w-]{43}$/.test(token)) throw unauthenticated();
          return json(res, store.track(token, route === "/cancel"));
        }
        throw notFound();
      };
    }
    function createShowroom({ dataDir, publicDir, adminToken, now = Date.now, trustProxy = false }) {
      if (typeof adminToken !== "string" || !/^[\x21-\x7e]{32,256}$/.test(adminToken)) {
        throw new Error("C\u1EA7n kh\xF3a qu\u1EA3n tr\u1ECB ng\u1EABu nhi\xEAn t\u1EEB 32 \u0111\u1EBFn 256 k\xFD t\u1EF1.");
      }
      const root = fs.realpathSync(publicDir);
      if (!fs.statSync(root).isDirectory()) throw new Error("\u0110\u01B0\u1EDDng d\u1EABn web kh\xF4ng h\u1EE3p l\u1EC7.");
      fs.mkdirSync(dataDir, { recursive: true, mode: 448 });
      const privateDir = fs.realpathSync(dataDir);
      if (within(root, privateDir)) throw new Error("H\xE3y \u0111\u1EB7t d\u1EEF li\u1EC7u kh\xE1ch b\xEAn ngo\xE0i th\u01B0 m\u1EE5c web.");
      const store = new RequestStore(privateDir, catalogReader(root), now);
      const handleApi = api(store, adminToken, now, trustProxy);
      const server = http.createServer({ requestTimeout: 45e3, headersTimeout: 15e3 }, async (req, res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("X-Frame-Options", "SAMEORIGIN");
        res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
        res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
        try {
          if (!req.url.startsWith("/") || req.url.startsWith("//") || req.url.includes("\\")) throw notFound();
          const url = new URL(req.url, "http://localhost");
          if (url.pathname.startsWith(prefix + "/")) await handleApi(req, res, url);
          else await servePublic(root, url.pathname, req, res);
        } catch (error) {
          if (res.headersSent || res.destroyed) return res.destroy();
          if (!req.complete) {
            res.setHeader("Connection", "close");
            req.resume();
          }
          const known = error instanceof HttpError;
          if (error.status === 429) res.setHeader("Retry-After", "600");
          json(res, { error: known ? error.message : "Ch\u01B0a x\u1EED l\xFD \u0111\u01B0\u1EE3c. H\xE3y th\u1EED l\u1EA1i sau." }, known ? error.status : 500);
        }
      });
      const observe = setInterval(() => {
        try {
          store.observeCatalog();
        } catch {
          console.error("Ch\u01B0a \u0111\u1ECDc \u0111\u01B0\u1EE3c gi\xE1 c\xF4ng khai c\u1EE7a showroom.");
        }
      }, 6e4);
      observe.unref();
      const cleanup = setInterval(() => {
        try {
          store.cleanup();
        } catch {
          console.error("Ch\u01B0a d\u1ECDn \u0111\u01B0\u1EE3c y\xEAu c\u1EA7u c\u0169 c\u1EE7a showroom.");
        }
      }, 36e5);
      cleanup.unref();
      server.once("close", () => {
        clearInterval(cleanup);
        clearInterval(observe);
        store.close();
      });
      let closing;
      function close() {
        if (!closing) closing = new Promise((resolve) => server.close(() => resolve()));
        return closing;
      }
      return { server, close };
    }
    if (require.main === module2) {
      const env = process.env;
      const port = Number(env.LC_SHOWROOM_PORT || env.PORT || 8787);
      const data = path.join(__dirname, "../../data");
      const { server, close } = createShowroom({
        dataDir: env.LC_SHOWROOM_DATA_DIR || path.join(data, "showroom"),
        publicDir: env.LC_SHOWROOM_PUBLIC_DIR || path.join(data, "web-dist"),
        adminToken: env.LC_SHOWROOM_ADMIN_TOKEN,
        trustProxy: env.LC_SHOWROOM_TRUST_PROXY === "1"
      });
      server.listen(port, "127.0.0.1", () => {
        console.log("LC Cues \u0111ang ch\u1EA1y t\u1EA1i http://127.0.0.1:" + server.address().port + "/");
      });
      process.once("SIGINT", close);
      process.once("SIGTERM", close);
    }
    module2.exports = { createShowroom };
  }
});

// showroom-inbox.js
var require_showroom_inbox = __commonJS({
  "showroom-inbox.js"(exports2, module2) {
    "use strict";
    var { changes, filters } = require_validation();
    function error(http, message) {
      return Object.assign(Error(message), { http });
    }
    function adminOrigin(env) {
      let url;
      try {
        url = new URL(env.LC_SHOWROOM_URL);
      } catch {
        return null;
      }
      const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
      if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
      if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
      return url.origin + "/api/showroom/admin/";
    }
    function requestPath(id) {
      if (typeof id !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id)) {
        throw error(400, "M\xE3 y\xEAu c\u1EA7u kh\xF4ng h\u1EE3p l\u1EC7.");
      }
      return "requests/" + id;
    }
    function createInbox(env = process.env, publicDir) {
      const base = adminOrigin(env);
      const token = env.LC_SHOWROOM_ADMIN_TOKEN;
      const ready = base && typeof token === "string" && /^[\x21-\x7e]{32,256}$/.test(token);
      async function call(path, patch, photo2 = false) {
        if (!ready) throw error(503, "Ch\u01B0a k\u1EBFt n\u1ED1i h\u1ED9p th\u01B0. Ki\u1EC3m tra LC_SHOWROOM_URL v\xE0 LC_SHOWROOM_ADMIN_TOKEN tr\u01B0\u1EDBc khi m\u1EDF Radar.");
        const headers = { Authorization: "Bearer " + token };
        if (patch) headers["Content-Type"] = "application/json";
        try {
          const response = await fetch(base + path, {
            redirect: "error",
            signal: AbortSignal.timeout(1e4),
            headers,
            method: patch ? "PATCH" : "GET",
            body: patch ? JSON.stringify(patch) : void 0
          });
          if (!response.ok) {
            await response.body?.cancel();
            const messages = {
              400: "Ki\u1EC3m tra b\u1ED9 l\u1ECDc, tr\u1EA1ng th\xE1i v\xE0 n\u1ED9i dung ph\u1EA3n h\u1ED3i.",
              401: "Kh\xF3a qu\u1EA3n tr\u1ECB h\u1ED9p th\u01B0 ch\u01B0a \u0111\xFAng.",
              404: "Kh\xF4ng t\xECm th\u1EA5y y\xEAu c\u1EA7u ho\u1EB7c \u1EA3nh. H\xE3y l\xE0m m\u1EDBi danh s\xE1ch.",
              409: "Tr\u1EA1ng th\xE1i ho\u1EB7c kho v\u1EEBa thay \u0111\u1ED5i. T\u1EA3i l\u1EA1i y\xEAu c\u1EA7u tr\u01B0\u1EDBc khi l\u01B0u.",
              429: "\u0110ang c\xF3 nhi\u1EC1u l\u01B0\u1EE3t truy c\u1EADp. Th\u1EED l\u1EA1i sau \xEDt ph\xFAt.",
              503: "M\xE1y ch\u1EE7 \u0111ang c\u1EADp nh\u1EADt kho. Th\u1EED l\u1EA1i sau."
            };
            throw error(response.status, messages[response.status] || "M\xE1y ch\u1EE7 ch\u01B0a x\u1EED l\xFD \u0111\u01B0\u1EE3c y\xEAu c\u1EA7u.");
          }
          const mime = response.headers.get("content-type")?.split(";")[0];
          if (mime !== (photo2 ? "image/jpeg" : "application/json")) {
            await response.body?.cancel();
            throw error(502, "Ki\u1EC3m tra \u0111\u1ECBa ch\u1EC9 d\u1ECBch v\u1EE5 nh\u1EADn y\xEAu c\u1EA7u c\u1EE7a website.");
          }
          if (photo2) return Buffer.from(await response.arrayBuffer());
          const data = await response.text();
          if (data.includes(token)) throw error(502, "Ph\u1EA3n h\u1ED3i t\u1EEB m\xE1y ch\u1EE7 kh\xF4ng h\u1EE3p l\u1EC7.");
          return JSON.parse(data);
        } catch (e) {
          if (e.http) throw e;
          throw error(502, "Ch\u01B0a k\u1EBFt n\u1ED1i \u0111\u01B0\u1EE3c m\xE1y ch\u1EE7 showroom. Ki\u1EC3m tra m\u1EA1ng v\xE0 th\u1EED l\u1EA1i.");
        }
      }
      async function compareCatalog() {
        const remote = await call("catalog");
        const local = publicDir && require_public().catalogReader(publicDir)()?.available;
        if (!local) throw error(503, "H\xE3y t\u1EA1o b\u1EA3n xem th\u1EED tr\xEAn m\xE1y tr\u01B0\u1EDBc khi \u0111\u1ED1i chi\u1EBFu.");
        if (!Array.isArray(remote?.products)) throw error(502, "Ch\u01B0a \u0111\u1ECDc \u0111\u01B0\u1EE3c kho m\xE1y ch\u1EE7.");
        const online = /* @__PURE__ */ new Map();
        for (const item of remote.products) {
          if (!/^K?\d{1,9}$/.test(item?.code) || online.has(item.code) || typeof item.name !== "string" || item.displayPrice !== null && !Number.isSafeInteger(item.displayPrice)) {
            throw error(502, "Kho m\xE1y ch\u1EE7 ch\u01B0a h\u1EE3p l\u1EC7. H\xE3y th\u1EED l\u1EA1i.");
          }
          online.set(item.code, item);
        }
        const rows = [];
        for (const code of /* @__PURE__ */ new Set([...local.keys(), ...online.keys()])) {
          const here = local.get(code);
          const there = online.get(code);
          const reasons = [];
          if (!there) reasons.push("Ch\u1EC9 c\xF3 tr\xEAn m\xE1y");
          else if (!here) reasons.push("Ch\u1EC9 c\xF3 tr\xEAn m\xE1y ch\u1EE7");
          else {
            if (!here.unitKey || !there.unitKey) reasons.push("Thi\u1EBFu kh\xF3a \u0111\u1ED1i chi\u1EBFu");
            else if (here.unitKey !== there.unitKey) reasons.push("Kh\xE1c c\xE2y");
            if (here.displayPrice !== there.displayPrice) reasons.push("Kh\xE1c gi\xE1");
            if (here.name !== there.name) reasons.push("Kh\xE1c t\xEAn");
          }
          const info = (item) => item ? { name: item.name, price: item.displayPrice } : null;
          if (reasons.length) rows.push({ code, reasons, local: info(here), remote: info(there) });
        }
        rows.sort((a, b) => a.code.localeCompare(b.code, "vi", { numeric: true }));
        return { local: local.size, remote: online.size, rows };
      }
      async function handle(input) {
        if (input?.action === "compare") return compareCatalog();
        if (input?.action === "stats") return call("stats");
        if (input?.action === "detail") return call(requestPath(input.id));
        try {
          if (input?.action === "list") {
            const params = new URLSearchParams();
            for (const key of ["kind", "status", "q", "code", "limit", "offset"]) {
              if (input[key] != null) params.set(key, input[key]);
            }
            filters(params);
            return call("requests?" + params);
          }
          if (input?.action === "update") {
            const patch = changes(input);
            if (patch.updatedAt === void 0) throw error(400, "T\u1EA3i l\u1EA1i y\xEAu c\u1EA7u tr\u01B0\u1EDBc khi l\u01B0u.");
            return call(requestPath(input.id), patch);
          }
        } catch (e) {
          if (e.status === 400) throw error(400, e.message);
          throw e;
        }
        throw error(400, "Thao t\xE1c h\u1ED9p th\u01B0 ch\u01B0a h\u1EE3p l\u1EC7.");
      }
      function photo(params) {
        const index = params.get("index");
        if (!/^[0-3]$/.test(index)) throw error(400, "V\u1ECB tr\xED \u1EA3nh kh\xF4ng h\u1EE3p l\u1EC7.");
        return call(requestPath(params.get("id")) + "/photos/" + index, void 0, true);
      }
      return { handle, photo };
    }
    module2.exports = { createInbox };
  }
});

// local-lab.js
module.exports = { ...require_server(), ...require_showroom_inbox() };
