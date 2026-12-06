// ============================================================
// AYERS AQUARIUMS - MAINTENANCE
//
// One tab per maintenance type. Every type shares these columns:
//   <Type> ID, Tank ID, Performed At, ..type fields.., Notes,
//   Performed By, Logged At, Status
//
// Tabs so far:
//   Water Changes   Percentage, Gallons, Filters Cleaned (Equipment IDs
//                   of the tank's filters that were cleaned, comma
//                   separated)
//
// Who can log: admins (any tank) and anyone whose Assigned Tanks
// include the tank. Corrections: admins or the person who logged it.
// Nothing is deleted: entries are retired.
// ============================================================

// Tab name for each maintenance type.
const MAINT_CONFIG = {
   waterChangesSheetName: "Water Changes"
};

// Columns of the Water Changes tab, in order.
// "Filter Cleaning" sits after Status rather than beside Filters Cleaned where it
// reads better: apiFormatWaterChangesTab_ addresses columns by letter, so putting
// it mid-list would move Status out from under its own dropdown. It holds what was
// done to each canister, as "EQ-4: Water Only, EQ-6: Full Cleaning".
const WATER_CHANGE_HEADERS = ["Water Change ID", "Tank ID", "Performed At", "Percentage", "Gallons",
                              "Filters Cleaned", "Notes", "Performed By", "Logged At", "Status",
                              "Filter Cleaning"];

// What can be done to a canister. Editable on the Lists screen like any other
// lookup, so these are only the starting values.
const FILTER_WORK = {
   list: "Filter Cleaning",
   defaults: ["Full Cleaning", "Water Only", "Propeller Only", "Water and Propeller", "Prefilter Only"]
};


// Returns the maintenance tabs, creating any that are missing.
function apiEnsureMaintTabs_() {
   const ss = apiSs_();
   let wc = ss.getSheetByName(MAINT_CONFIG.waterChangesSheetName);
   if (!wc) {
      wc = ss.insertSheet(MAINT_CONFIG.waterChangesSheetName);
      wc.getRange(1, 1, 1, WATER_CHANGE_HEADERS.length).setValues([WATER_CHANGE_HEADERS])
        .setFontWeight("bold").setBackground("#d9d9d9");
      wc.setFrozenRows(1);
      apiFormatWaterChangesTab_(wc);
   }
   else apiTopUpHeaders_(wc, WATER_CHANGE_HEADERS);
   return { waterChanges: wc };
}

// Date formats, Status dropdown and column widths for a new Water Changes tab.
function apiFormatWaterChangesTab_(sh) {
   sh.getRange("C2:C").setNumberFormat("m/d/yyyy h:mm am/pm");
   sh.getRange("I2:I").setNumberFormat("m/d/yyyy h:mm am/pm");
   sh.getRange("J2:J").setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(["Active", "Retired"], true).setAllowInvalid(false).build());
   sh.setColumnWidth(3, 150); sh.setColumnWidth(6, 140); sh.setColumnWidth(7, 280);
}

// Maintenance data for the app's startup load.
// "EQ-4: Water Only, EQ-6: Full Cleaning" back into { "EQ-4": "Water Only", ... }.
function apiParseFilterWork_(text) {
   const out = {};
   String(text || "").split(",").forEach(function (part) {
      const bits = String(part).split(":");
      if (bits.length < 2) return;
      const id = bits.shift().trim();
      const val = bits.join(":").trim();
      if (id && val) out[id] = val;
   });
   return out;
}

function apiMaintBootstrap_(user) {
   const tabs = apiEnsureMaintTabs_();
   apiSeedFilterWork_();
   return { waterChanges: apiReadSheetRows_(tabs.waterChanges, "Water Change ID"),
            filterCleaningOptions: apiFilterCleaningOptions_() };
}

// Active filter equipment assigned to a tank (Category starting "Filter").
function apiTankFilters_(tankId) {
   const equipment = apiReadTable_("equipment").rows;
   const isFilter = id => {
      const e = equipment.find(r => r["Equipment ID"] === id);
      return e && /^filter/i.test(String(e["Category"] || "")) && String(e["Status"]) !== "Retired";
   };
   return apiReadTable_("assignments").rows
      .filter(a => a["Tank ID"] === tankId && a["Active"] === true && !a["Date Removed"] && isFilter(a["Item ID"]))
      .map(a => a["Item ID"]);
}

// Admins, or the person who logged the entry, can correct or retire it.
function apiCanCorrectBy_(user, who) {
   return apiCan_(user, "allTanks") || (!!who && who === apiWho_(user));
}

// Percentage and gallons: either may be given; the other is filled in from what
// the tank actually HOLDS on the day of the change (Volumes.gs), not its rated
// size. A rated 80 that really holds 72 made every percentage here read low.
// `when` is the date the change was performed, so a back-dated entry is worked
// out against the volume that was true then rather than the volume today.
function apiWaterChangeAmounts_(tankId, pctIn, galIn, when) {
   const blank = v => v === undefined || v === null || String(v).trim() === "";
   let pct = blank(pctIn) ? "" : apiNumber_(pctIn, "Percentage");
   let gal = blank(galIn) ? "" : apiNumber_(galIn, "Gallons");
   if (pct !== "" && (pct <= 0 || pct > 100)) throw apiError_("INVALID", "Percentage must be between 0 and 100.");
   if (gal !== "" && gal <= 0) throw apiError_("INVALID", "Gallons must be more than 0.");
   // Falls back to the rated size, and says which it used, when no volume is recorded.
   const vol = apiTankVolumeOn_(tankId, when || new Date()).gallons;
   if (vol > 0) {
      if (pct !== "" && gal === "") gal = Math.round(vol * pct / 10) / 10;
      else if (gal !== "" && pct === "") pct = Math.round(gal / vol * 1000) / 10;
   }
   return { pct: pct, gal: gal };
}

// Checks that each filter ID is a filter assigned to the tank (keep: IDs already on the
// entry, allowed even if since moved) and returns them comma-separated.
function apiCleanFilters_(tankId, list, keep) {
   const allowed = apiTankFilters_(tankId).concat(keep || []);
   const out = [];
   (Array.isArray(list) ? list : String(list || "").split(",")).map(s => String(s).trim()).filter(Boolean).forEach(id => {
      if (allowed.indexOf(id) === -1) throw apiError_("INVALID", id + " isn't a filter assigned to this tank.");
      if (out.indexOf(id) === -1) out.push(id);
   });
   return out.join(", ");
}

// Only a canister has a prefilter worth recording separately, so only a canister
// may be marked prefilter-only. A hang-on-back's sponge is part of cleaning it.
function apiIsCanister_(equipmentId) {
   const rec = apiFindById_("equipment", String(equipmentId || "").trim());
   return !!rec && /canister/i.test(String(rec["Category"] || ""));
}

// The options, from the Lookups tab, falling back to the starting set.
function apiFilterCleaningOptions_() {
   const vals = apiReadLookups_().filter(r => r.type === FILTER_WORK.list && !r.inactive).map(r => r.value);
   return vals.length ? vals : FILTER_WORK.defaults;
}

// Puts the starting options on the Lookups tab, if that list is empty.
function apiSeedFilterWork_() {
   if (apiReadLookups_().some(r => r.type === FILTER_WORK.list)) return;
   const system = { id: "", email: "", name: "Setup", role: "Admin", tanks: [] };
   FILTER_WORK.defaults.forEach(v => apiEnsureLookupValue_(FILTER_WORK.list, v, system));
}

// What was done to each canister, stored as "EQ-4: Water Only, EQ-6: Full Cleaning".
// Recording the whole job rather than one tick is the point: "cleaned" alone never
// said whether the canister was stripped down or the water just changed out.
// A canister ticked as cleaned must say which, so the history is never ambiguous.
function apiCleanFilterWork_(map, cleaned) {
   const did = String(cleaned || "").split(",").map(s => s.trim()).filter(Boolean);
   const options = apiFilterCleaningOptions_();
   const m = map && typeof map === "object" && !Array.isArray(map) ? map : {};
   const out = [];
   did.forEach(id => {
      // Only a canister has water and a propeller to tell apart; a hang-on-back
      // is cleaned or it isn't.
      if (!apiIsCanister_(id)) return;
      const raw = String(m[id] || "").trim();
      if (!raw) throw apiError_("INVALID", "Say what was cleaned on " + id + ".");
      const hit = options.filter(function (o) { return o.toLowerCase() === raw.toLowerCase(); })[0];
      if (!hit) throw apiError_("INVALID", raw + " isn't one of the filter cleaning options.");
      out.push(id + ": " + hit);
   });
   // Work recorded against a filter that wasn't cleaned is a mistake, not a detail.
   Object.keys(m).forEach(function (id) {
      if (String(m[id] || "").trim() && did.indexOf(id) === -1) {
         throw apiError_("INVALID", id + " has cleaning recorded but isn't ticked as cleaned.");
      }
   });
   return out.join(", ");
}


// ------------------------------------------------------------
// Water changes
// req: { tankId, performedAt, percentage, gallons, filters: [EQ-..], notes }
// ------------------------------------------------------------
function apiLogWaterChange_(req, user) {
   const tankId = String(req.tankId || "");
   const tank = apiFindById_("tanks", tankId);
   if (!tank) throw apiError_("INVALID", "Choose a tank.");
   if (!apiCanLogTank_(user, tankId)) throw apiError_("FORBIDDEN", "You can't log maintenance for that tank.");
   const amt = apiWaterChangeAmounts_(tankId, req.percentage, req.gallons, req.performedAt);
   const filters = apiCleanFilters_(tankId, req.filters);
   const filterWork = apiCleanFilterWork_(req.filterCleaning, filters);
   const tabs = apiEnsureMaintTabs_();
   const id = apiNextSeqId_(apiReadSheetRows_(tabs.waterChanges, "Water Change ID"), "Water Change ID", "WC-");
   apiAppendRow_(tabs.waterChanges, {
      "Water Change ID": id, "Tank ID": tankId, "Performed At": apiParseDateTime_(req.performedAt),
      "Percentage": amt.pct, "Gallons": amt.gal, "Filters Cleaned": filters,
      "Notes": String(req.notes || "").trim(), "Performed By": apiWho_(user), "Logged At": new Date(), "Status": "Active",
      "Filter Cleaning": filterWork
   });
   apiLog_(user, "Log water change", "Water Changes", id + " / " + tankId,
      [amt.pct !== "" ? amt.pct + "%" : "", amt.gal !== "" ? amt.gal + " gal" : "", filters ? "filters cleaned: " + filters : ""].filter(Boolean).join(", "));
   return { id: id };
}

// A Water Changes row by ID, or NOT_FOUND.
function apiFindWaterChange_(tabs, id) {
   const row = apiReadSheetRows_(tabs.waterChanges, "Water Change ID").find(r => r["Water Change ID"] === id);
   if (!row) throw apiError_("NOT_FOUND", "That water change no longer exists.");
   return row;
}

// req: { id, values: { performedAt?, percentage?, gallons?, filters?, notes? } }
function apiUpdateWaterChange_(req, user) {
   const tabs = apiEnsureMaintTabs_();
   const row = apiFindWaterChange_(tabs, req.id);
   if (!apiCanCorrectBy_(user, row["Performed By"])) throw apiError_("FORBIDDEN", "Only an admin or the person who logged it can change this.");
   const v = req.values || {};
   const values = {};
   if ("performedAt" in v) values["Performed At"] = apiParseDateTime_(v.performedAt);
   if ("percentage" in v || "gallons" in v) {
      // The date the change happened decides the volume, so an edit that moves the
      // date re-reads against the volume in effect on the NEW date.
      const when = "performedAt" in v ? v.performedAt : row["Performed At"];
      const amt = apiWaterChangeAmounts_(row["Tank ID"], "percentage" in v ? v.percentage : row["Percentage"], "gallons" in v ? v.gallons : row["Gallons"], when);
      values["Percentage"] = amt.pct; values["Gallons"] = amt.gal;
   }
   if ("filters" in v) {
      const had = String(row["Filters Cleaned"] || "").split(",").map(s => s.trim()).filter(Boolean);
      values["Filters Cleaned"] = apiCleanFilters_(row["Tank ID"], v.filters, had);
   }
   if ("filterCleaning" in v || "filters" in v) {
      // Checked against whatever the cleaned list ends up as, so unticking a filter
      // can't leave its cleaning behind.
      const cleaned = "Filters Cleaned" in values ? values["Filters Cleaned"] : row["Filters Cleaned"];
      const sent = "filterCleaning" in v ? v.filterCleaning : apiParseFilterWork_(row["Filter Cleaning"]);
      values["Filter Cleaning"] = apiCleanFilterWork_(sent, cleaned);
   }
   if ("notes" in v) values["Notes"] = String(v.notes || "").trim();
   const changes = apiWriteChanges_(tabs.waterChanges, row._row, row, values);
   if (changes.length) apiLog_(user, "Edit", "Water Changes", row["Water Change ID"], changes.join("; "));
   return { updated: changes.length };
}

// Retires (or, with req.restore, restores) a water change entry.
function apiRetireWaterChange_(req, user) {
   const tabs = apiEnsureMaintTabs_();
   const row = apiFindWaterChange_(tabs, req.id);
   if (!apiCanCorrectBy_(user, row["Performed By"])) throw apiError_("FORBIDDEN", "Only an admin or the person who logged it can change this.");
   const changes = apiWriteChanges_(tabs.waterChanges, row._row, row, { "Status": req.restore ? "Active" : "Retired" });
   if (changes.length) apiLog_(user, req.restore ? "Restore" : "Retire", "Water Changes", row["Water Change ID"], changes.join("; "));
   return { updated: changes.length };
}


// ============================================================
// MAINTENANCE NOTES
//
// One row per thing done to a tank that isn't a water change:
// light settings changed, filter intake moved, UV bulb replaced.
// Each note belongs to a tank, can point at a piece of equipment
// (or any record), and can carry a date it's due again.
// Types come from the Lookups tab, so they're managed on the
// Dropdown lists screen like every other list.
// ============================================================
const MNOTE_CONFIG = {
   sheetName: "Maintenance Notes",
   prefix: "MN-",
   typeList: "Maintenance Type",
   // Seeded into Lookups the first time the tab is made.
   defaultTypes: ["Light settings", "Equipment moved", "Part replaced", "Cleaning", "Repair", "Other"]
};

const MAINT_NOTE_HEADERS = ["Note ID", "Tank ID", "Item ID", "Maintenance Type", "Summary", "Notes",
                            "Done At", "Due Date", "Logged By", "Logged At", "Status"];

function apiEnsureNotesTab_() {
   const ss = apiSs_();
   let sh = ss.getSheetByName(MNOTE_CONFIG.sheetName);
   if (!sh) {
      sh = ss.insertSheet(MNOTE_CONFIG.sheetName);
      sh.getRange(1, 1, 1, MAINT_NOTE_HEADERS.length).setValues([MAINT_NOTE_HEADERS])
        .setFontWeight("bold").setBackground("#d9d9d9");
      sh.setFrozenRows(1);
      sh.getRange("G2:H").setNumberFormat("m/d/yyyy");
      sh.getRange("J2:J").setNumberFormat("m/d/yyyy h:mm am/pm");
      sh.getRange("K2:K").setDataValidation(SpreadsheetApp.newDataValidation()
         .requireValueInList(["Active", "Retired"], true).setAllowInvalid(false).build());
      sh.setColumnWidth(5, 260); sh.setColumnWidth(6, 300);
      apiSeedNoteTypes_();
   }
   return sh;
}

// Puts the starting types on the Lookups tab, if that list is empty.
function apiSeedNoteTypes_() {
   const have = apiReadLookups_().some(r => r.type === MNOTE_CONFIG.typeList);
   if (have) return;
   const system = { id: "", email: "", name: "Setup", role: "Admin", tanks: [] };
   MNOTE_CONFIG.defaultTypes.forEach(v => apiEnsureLookupValue_(MNOTE_CONFIG.typeList, v, system));
}

function apiReadMaintNotes_() {
   return apiReadSheetRows_(apiEnsureNotesTab_(), "Note ID");
}

// The types to offer in the form: the active Lookups values for this list.
function apiMaintNoteTypes_() {
   const types = apiReadLookups_().filter(r => r.type === MNOTE_CONFIG.typeList && !r.inactive).map(r => r.value);
   return apiSortList_(types.length ? types : MNOTE_CONFIG.defaultTypes);
}

function apiMaintNotesBootstrap_(user) {
   const strip = r => { const o = Object.assign({}, r); delete o._row; return o; };
   return { maintNotes: apiReadMaintNotes_().map(strip), maintNoteTypes: apiMaintNoteTypes_() };
}

// Checks and tidies what the form sent. isNew requires a tank, a type and a summary.
function apiCleanMaintNote_(req, user, isNew, current) {
   const out = {};
   const has = k => k in req && req[k] !== undefined;
   if (isNew || has("tankId")) {
      const tankId = String(req.tankId || "").trim();
      if (!apiFindById_("tanks", tankId)) throw apiError_("INVALID", "Choose a tank.");
      if (!apiCanLogTank_(user, tankId)) throw apiError_("FORBIDDEN", "You can't log maintenance for that tank.");
      out["Tank ID"] = tankId;
   }
   if (isNew || has("itemId")) {
      const itemId = String(req.itemId || "").trim();
      if (itemId && !apiPriceRecord_(itemId)) throw apiError_("INVALID", itemId + " doesn't exist.");
      out["Item ID"] = itemId;
   }
   if (isNew || has("type")) {
      let type = String(req.type || "").replace(/\s+/g, " ").trim();
      if (!type) throw apiError_("INVALID", "Choose what kind of maintenance this was.");
      const known = apiMaintNoteTypes_().find(t => t.toLowerCase() === type.toLowerCase());
      // A new kind is added to the list, for admins only (same rule as the other lists).
      if (known) type = known;
      else if (apiCan_(user, "manageLists")) type = apiEnsureLookupValue_(MNOTE_CONFIG.typeList, type, user);
      else throw apiError_("INVALID", "Choose a kind from the list.");
      out["Maintenance Type"] = type;
   }
   if (isNew || has("summary")) {
      const summary = String(req.summary || "").replace(/\s+/g, " ").trim();
      if (!summary) throw apiError_("INVALID", "Say what was done.");
      out["Summary"] = summary.slice(0, 200);
   }
   if (isNew || has("notes")) out["Notes"] = String(req.notes || "").trim();
   if (isNew || has("doneAt")) out["Done At"] = req.doneAt ? apiParseDate_(String(req.doneAt).slice(0, 10)) : new Date();
   if (isNew || has("dueDate")) {
      const due = String(req.dueDate || "").slice(0, 10);
      if (due) {
         const doneText = out["Done At"] instanceof Date ? Utilities.formatDate(out["Done At"], apiSs_().getSpreadsheetTimeZone(), "yyyy-MM-dd")
                        : String((current || {})["Done At"] || "").slice(0, 10);
         if (doneText && due < doneText) throw apiError_("INVALID", "The due date can't be before the date it was done.");
      }
      out["Due Date"] = due ? apiParseDate_(due) : "";
   }
   return out;
}

// req: { tankId, itemId?, type, summary, notes?, doneAt?, dueDate?, replacesId? }
// replacesId: doing a due job again — the old note's due date is cleared.
function apiAddMaintNote_(req, user) {
   const sheet = apiEnsureNotesTab_();
   const values = apiCleanMaintNote_(req, user, true);
   const rows = apiReadSheetRows_(sheet, "Note ID");
   const id = apiNextSeqId_(rows, "Note ID", MNOTE_CONFIG.prefix);
   apiAppendRow_(sheet, Object.assign({ "Note ID": id }, values,
      { "Logged By": apiWho_(user), "Logged At": new Date(), "Status": "Active" }));
   let replaced = "";
   if (req.replacesId) {
      const old = rows.find(r => r["Note ID"] === String(req.replacesId).trim());
      if (old && old["Due Date"]) {
         apiWriteChanges_(sheet, old._row, old, { "Due Date": "" });
         replaced = old["Note ID"];
      }
   }
   apiLog_(user, "Add", "Maintenance Notes", id + " / " + values["Tank ID"],
           values["Maintenance Type"] + ": " + values["Summary"] +
           (values["Item ID"] ? " (" + values["Item ID"] + ")" : "") +
           (replaced ? "; done again, " + replaced + " no longer due" : ""));
   return { id: id, replaced: replaced };
}

// req: { id, values: { ...same fields... } }
function apiUpdateMaintNote_(req, user) {
   const sheet = apiEnsureNotesTab_();
   const row = apiFindMaintNote_(sheet, req.id);
   if (!apiCanCorrectBy_(user, row["Logged By"])) throw apiError_("FORBIDDEN", "Only an admin or the person who logged it can change this.");
   const values = apiCleanMaintNote_(req.values || {}, user, false, row);
   const changes = apiWriteChanges_(sheet, row._row, row, values);
   if (changes.length) apiLog_(user, "Edit", "Maintenance Notes", row["Note ID"], changes.join("; "));
   return { id: row["Note ID"], changes: changes.length };
}

// Retired, not deleted, like every other maintenance entry.
function apiRetireMaintNote_(req, user) {
   const sheet = apiEnsureNotesTab_();
   const row = apiFindMaintNote_(sheet, req.id);
   if (!apiCanCorrectBy_(user, row["Logged By"])) throw apiError_("FORBIDDEN", "Only an admin or the person who logged it can remove this.");
   apiWriteChanges_(sheet, row._row, row, { "Status": "Retired" });
   apiLog_(user, "Retire", "Maintenance Notes", row["Note ID"], row["Summary"]);
   return { id: row["Note ID"] };
}

function apiFindMaintNote_(sheet, id) {
   const row = apiReadSheetRows_(sheet, "Note ID").find(r => r["Note ID"] === String(id || "").trim());
   if (!row) throw apiError_("NOT_FOUND", "That note no longer exists.");
   return row;
}

// Used when a tank or a record is deleted (Delete.gs).
function apiDeleteMaintNotesWhere_(header, id) {
   const sheet = apiSs_().getSheetByName(MNOTE_CONFIG.sheetName);
   if (!sheet) return 0;
   if (header === "Item ID") {
      // The note still describes work on the tank: just unlink the item.
      let n = 0;
      apiReadSheetRows_(sheet, "Note ID").forEach(r => {
         if (String(r["Item ID"]).trim() === String(id).trim()) { apiWriteChanges_(sheet, r._row, r, { "Item ID": "" }); n++; }
      });
      return n;
   }
   return apiDeleteRowsWhere_(sheet, header, v => String(v).trim() === String(id).trim()).count;
}
