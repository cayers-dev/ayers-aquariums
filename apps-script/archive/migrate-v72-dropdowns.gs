
// TEMPORARY migration — removed right after it runs.
var MIG_LISTS = {
   "Water Type": ["Freshwater", "Saltwater"],
   "Product Type": ["Medication", "Water Conditioner", "Buffer / Water Chemistry", "Plant Fertilizer",
                    "Plant Supplement", "Bacterial Supplement", "Mineral / Remineralizer", "Chemical Filter Media"],
   "Safety": ["Yes", "Yes, with care", "Caution", "No", "Not applicable"],
   "Yes No": ["Yes", "No"],
   "UV Handling": ["Leave on", "Turn off during treatment", "Turn off for 24–48 hours", "Follow the manufacturer's guidance"],
   "Temperament": ["Peaceful", "Peaceful but nippy", "Semi-aggressive", "Aggressive", "Territorial"]
};
// Fields that keep their old sentence in a note column beside them.
var MIG_NOTED = ["Fish Safe", "Shrimp Safe", "Snail Safe", "Plant Safe", "Biofilter Safe",
                 "Remove Carbon / Chemical Media", "UV Sterilizer"];

function migSafety_(v) {
   const t = String(v).trim();
   if (!t) return "";
   if (/^yes$/i.test(t)) return "Yes";
   if (/^not applicable/i.test(t)) return "Not applicable";
   if (/^no\b/i.test(t)) return "No";
   if (/caution/i.test(t)) return "Caution";
   if (/^yes\b/i.test(t) || /safe\b/i.test(t) || /less stressful|directly adds/i.test(t)) return "Yes, with care";
   return "Caution";
}
function migYesNo_(v) {
   const t = String(v).trim();
   if (!t) return "";
   return /^yes/i.test(t) ? "Yes" : /^no/i.test(t) ? "No" : "Yes";
}
function migUv_(v) {
   const t = String(v).trim();
   if (!t) return "";
   if (/normal operation|do not turn|^on\b/i.test(t)) return "Leave on";
   if (/24-48|24–48/i.test(t)) return "Turn off for 24–48 hours";
   if (/turn off/i.test(t)) return "Turn off during treatment";
   return "Follow the manufacturer's guidance";
}
function migWaterType_(v) {
   const t = String(v).trim();
   if (!t) return "";
   const out = [];
   if (/fresh/i.test(t)) out.push("Freshwater");
   if (/marine|salt|reef/i.test(t)) out.push("Saltwater");
   return out.join(", ") || "Freshwater";
}
function migProductType_(v) {
   const t = String(v).trim();
   if (!t) return "";
   if (/bacteri/i.test(t)) return "Bacterial Supplement";
   if (/buffer|chemistry/i.test(t)) return "Buffer / Water Chemistry";
   if (/adsorb|filter media|polymer/i.test(t)) return "Chemical Filter Media";
   if (/remineral|mineral/i.test(t)) return "Mineral / Remineralizer";
   if (/fertilizer/i.test(t)) return "Plant Fertilizer";
   if (/plant supplement|carbon|potassium/i.test(t)) return "Plant Supplement";
   if (/conditioner|dechlor|detox/i.test(t)) return "Water Conditioner";
   if (/medication|treatment/i.test(t)) return "Medication";
   return "Medication";
}
function migTemperament_(v) {
   const t = String(v).trim();
   if (!t) return "";
   if (/territorial/i.test(t)) return "Territorial";
   if (/semi[- ]?aggressive/i.test(t)) return "Semi-aggressive";
   if (/aggressive/i.test(t)) return "Aggressive";
   if (/nippy|fin[- ]?nip/i.test(t)) return "Peaceful but nippy";
   if (/peaceful|calm|shy|docile|community/i.test(t)) return "Peaceful";
   return "Peaceful";
}

function dropdownMigrate() {
   const ss = apiSs_();
   const notes = [];
   const changes = [];

   // 1. The new lists on Lookups.
   const lk = ss.getSheetByName("Lookups");
   const lkv = lk.getDataRange().getValues();
   const have = {};
   lkv.slice(1).forEach(function (r) { have[String(r[0]).trim() + "||" + String(r[1]).trim()] = true; });
   const add = [];
   Object.keys(MIG_LISTS).forEach(function (type) {
      MIG_LISTS[type].forEach(function (v) { if (!have[type + "||" + v]) add.push([type, v, "", ""]); });
   });
   if (add.length) {
      lk.getRange(lk.getLastRow() + 1, 1, add.length, 4).setValues(add);
      notes.push("Lookups: added " + add.length + " values across " + Object.keys(MIG_LISTS).length + " lists");
   }

   // 2. Medications: note columns beside the fields that lose their sentence.
   const med = ss.getSheetByName("Medication and Supplements");
   MIG_NOTED.forEach(function (f) { apiEnsureColumn_(med, f + " Note"); });
   const sp = ss.getSheetByName("Species");
   apiEnsureColumn_(sp, "Temperament Note");
   notes.push("added " + (MIG_NOTED.length + 1) + " note columns");

   // 3. Convert the records.
   const convert = function (sheet, label, map) {
      const v = sheet.getDataRange().getValues();
      const head = v[0].map(function (x) { return String(x).trim(); });
      for (var r = 1; r < v.length; r++) {
         const id = String(v[r][0]).trim();
         if (!id) continue;
         Object.keys(map).forEach(function (field) {
            const c = head.indexOf(field);
            if (c === -1) return;
            const was = String(v[r][c]).trim();
            if (!was) return;
            const now = map[field](was);
            if (now === was) return;
            sheet.getRange(r + 1, c + 1).setValue(now);
            changes.push(label + " " + id + " · " + field + ": \"" + was + "\" → \"" + now + "\"");
            // The sentence it used to hold, kept beside it.
            const nc = head.indexOf(field + " Note");
            if (nc !== -1 && !String(v[r][nc]).trim()) sheet.getRange(r + 1, nc + 1).setValue(was);
         });
      }
   };
   convert(med, "MED", {
      "Water Type": migWaterType_, "Product Type": migProductType_,
      "Fish Safe": migSafety_, "Shrimp Safe": migSafety_, "Snail Safe": migSafety_,
      "Plant Safe": migSafety_, "Biofilter Safe": migSafety_,
      "Remove Carbon / Chemical Media": migYesNo_, "UV Sterilizer": migUv_
   });
   convert(sp, "FS", { "Temperament": migTemperament_ });

   // 4. Manufacturers already on the medications join the shared list.
   const mv = med.getDataRange().getValues();
   const mh = mv[0].map(function (x) { return String(x).trim(); });
   const mc = mh.indexOf("Manufacturer");
   const mans = {};
   for (var i = 1; i < mv.length; i++) { const m = String(mv[i][mc]).trim(); if (m) mans[m] = true; }
   const lists = apiReadLists_(ss);
   const known = (lists["Manufacturer"] || []).map(function (x) { return String(x).toLowerCase(); });
   const newMans = Object.keys(mans).filter(function (m) { return known.indexOf(m.toLowerCase()) === -1; });
   if (newMans.length) {
      lk.getRange(lk.getLastRow() + 1, 1, newMans.length, 4)
        .setValues(newMans.map(function (m) { return ["Manufacturer", m, "", ""]; }));
      notes.push("Manufacturer list: added " + newMans.join(", "));
   }

   // 5. The Data Entry role, and Editors being allowed to extend lists.
   const roles = apiEnsureRolesTab_();
   const rv = roles.getDataRange().getValues();
   const rh = rv[0].map(function (x) { return String(x).trim(); });
   const capCol = {};
   ROLE_CONFIG.caps.forEach(function (c) { capCol[c[0]] = rh.indexOf(c[1]); });
   let editorRow = -1, dataRow = -1;
   for (var k = 1; k < rv.length; k++) {
      const name = String(rv[k][0]).trim().toLowerCase();
      if (name === "editor") editorRow = k + 1;
      if (name === "data entry") dataRow = k + 1;
   }
   if (editorRow > 0 && capCol["manageLists"] !== -1) {
      roles.getRange(editorRow, capCol["manageLists"] + 1).setValue(true);
      notes.push("Editor: Dropdown lists turned on");
   }
   if (dataRow === -1) {
      const has = ROLE_CONFIG.defaults["Data Entry"];
      const row = ["Data Entry", "Enters records and picks from the lists, but can't add new values to them."]
         .concat(apiCapKeys_().map(function (key) { return has.indexOf(key) !== -1; }));
      roles.getRange(roles.getLastRow() + 1, 1, 1, row.length).setValues([row]);
      notes.push("added the Data Entry role");
   } else notes.push("Data Entry role already there");
   apiClearRolesCache_();
   apiSyncUserRoleValidation_();

   // 6. Connor and Jasper onto it.
   const usersSheet = apiSs_().getSheetByName(API_CONFIG.usersSheetName);
   const uv = usersSheet.getDataRange().getValues();
   const uh = uv[0].map(function (x) { return String(x).trim(); });
   const uName = uh.indexOf("Name"), uRole = uh.indexOf("Role"), uMail = uh.indexOf("Email");
   const moved = [], everyone = [];
   for (var q = 1; q < uv.length; q++) {
      const name = String(uv[q][uName] || "").trim();
      if (!name && !String(uv[q][uMail] || "").trim()) continue;
      everyone.push(name + " [" + String(uv[q][uRole]).trim() + "]");
      if (!/^(connor|jasper)\b/i.test(name)) continue;
      const was = String(uv[q][uRole]).trim();
      if (was.toLowerCase() === "data entry") { moved.push(name + ": already Data Entry"); continue; }
      usersSheet.getRange(q + 1, uRole + 1).setValue("Data Entry");
      moved.push(name + ": " + was + " \u2192 Data Entry");
   }
   apiClearUsersCache_();
   notes.push(moved.length ? "moved: " + moved.join("; ")
                           : "no user named Connor or Jasper; everyone on App Users: " + everyone.join(", "));

   SpreadsheetApp.flush();
   const out = { notes: notes, changeCount: changes.length, changes: changes.slice(0, 60) };
   Logger.log(JSON.stringify(out));
   return out;
}
