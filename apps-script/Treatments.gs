// ============================================================
// TREATMENTS (medication courses) and STOCK
//   Treatments tab:       one row per course — tank, medication, dose, how often,
//                         how many doses (blank = ongoing), reason, water change, notes.
//   Treatment Doses tab:  one row per dose given.
//   Stock:                a manual "Stock" field (On hand / Need to order / Out of stock)
//                         on medications and on typed price-tracker items. Receipt lines
//                         set it to "On hand".
// Admins can change anything; Editors their own tanks. Everyone signed in can look.
// ============================================================

const TRT_CONFIG = {
   sheetName: "Treatments",
   prefix: "TRT-",
   headers: ["Treatment ID", "Tank ID", "Product ID", "Reason", "Dose Amount", "Dose Unit", "Every Days", "Days Of Week",
             "Ends On", "Total Doses", "End Date",
             "Start Date", "Water Change", "Remove Carbon", "Notes", "Status", "Started By", "Started At", "Ended At"],
   dosesSheetName: "Treatment Doses",
   dosePrefix: "TD-",
   doseHeaders: ["Dose ID", "Treatment ID", "Tank ID", "Product ID", "Dose No", "Dose Amount", "Dose Unit", "Given At", "Given By", "Notes"],
   statuses: ["Active", "Completed", "Stopped"],
   // A course runs either every N days or on chosen weekdays, never both.
   schedules: ["days", "weekdays"],
   // Mon=1 … Sun=7, stored as "1,3,5" so the sheet stays readable.
   weekdayNames: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
   // How a course finishes.
   endsOn: ["doses", "date", "manual"],
   unitList: "Dose Unit",
   stockList: "Stock Status"
};

function apiTreatmentsSheet_() {
   return apiPriceTab_(TRT_CONFIG.sheetName, TRT_CONFIG.headers, { 4: 200, 12: 240 },
                       { "I2:I": "m/d/yyyy", "O2:O": "m/d/yyyy h:mm am/pm", "P2:P": "m/d/yyyy h:mm am/pm" });
}
function apiTreatmentDosesSheet_() {
   return apiPriceTab_(TRT_CONFIG.dosesSheetName, TRT_CONFIG.doseHeaders, { 10: 240 }, { "H2:H": "m/d/yyyy h:mm am/pm" });
}
const apiReadTreatments_ = () => apiReadPriceTab_(TRT_CONFIG.sheetName, "Treatment ID");
const apiReadTreatmentDoses_ = () => apiReadPriceTab_(TRT_CONFIG.dosesSheetName, "Dose ID");

// `lists` comes from the caller (apiBootstrap_ has already read them).
function apiTreatmentsBootstrap_(lists) {
   const strip = r => { const o = Object.assign({}, r); delete o._row; return o; };
   lists = lists || apiReadLists_(apiSs_());
   const doses = apiReadTreatmentDoses_();
   const counts = {}, latest = {};
   doses.forEach(function (d) {
      const t = String(d["Treatment ID"] || "");
      if (!t) return;
      counts[t] = (counts[t] || 0) + 1;
      const given = d["Given At"] instanceof Date ? d["Given At"] : new Date(d["Given At"]);
      if (!isNaN(given.getTime()) && (!latest[t] || given > latest[t])) latest[t] = given;
   });
   const treatments = apiReadTreatments_().map(function (r) {
      const o = strip(r);
      const id = r["Treatment ID"];
      o.nextDose = apiNextDoseDate_(r, counts[id] || 0, latest[id] || null);
      o.lastDose = latest[id] ? Utilities.formatDate(latest[id], apiSs_().getSpreadsheetTimeZone(), "yyyy-MM-dd HH:mm") : "";
      o.how = apiTreatmentHow_(r);
      return o;
   });
   return { treatments: treatments, treatmentDoses: doses.map(strip),
            doseUnits: lists[TRT_CONFIG.unitList] || [], stockOptions: lists[TRT_CONFIG.stockList] || [],
            weekdayNames: TRT_CONFIG.weekdayNames };
}

function apiRequireTankEdit_(user, tankId) {
   if (!tankId) throw apiError_("INVALID", "Choose a tank.");
   if (!apiCanEditTank_(user, tankId)) throw apiError_("FORBIDDEN", "You can't change treatments for that tank.");
   if (!apiFindById_("tanks", tankId)) throw apiError_("INVALID", "Tank " + tankId + " doesn't exist.");
}

// Checks the fields shared by adding and editing a course.
function apiCleanTreatment_(raw, user) {
   const num = v => String(v === undefined || v === null ? "" : v).replace(/[,\s]/g, "");
   const amount = Number(num(raw.doseAmount));
   if (num(raw.doseAmount) === "" || isNaN(amount) || amount <= 0) throw apiError_("INVALID", "Enter the dose as a number above 0, like 5.");
   const unit = String(raw.doseUnit || "").replace(/\s+/g, " ").trim();
   if (!unit) throw apiError_("INVALID", "Choose or type a dose unit, like mL.");
   // Either every N days or on chosen weekdays. "days" stays the default so a
   // request written before weekdays existed still means what it did.
   const schedule = TRT_CONFIG.schedules.indexOf(String(raw.schedule || "days")) !== -1 ? String(raw.schedule || "days") : "days";
   let every = "", weekdays = "";
   if (schedule === "weekdays") {
      weekdays = apiCleanWeekdays_(raw.daysOfWeek);
      if (!weekdays) throw apiError_("INVALID", "Pick at least one day of the week.");
   } else {
      every = Number(num(raw.everyDays));
      if (num(raw.everyDays) === "" || isNaN(every) || every < 1) throw apiError_("INVALID", "Enter how often as a whole number of days, like 2.");
      every = Math.round(every);
   }

   // How it finishes: after a number of doses, on a date, or when he stops it.
   const endsOn = TRT_CONFIG.endsOn.indexOf(String(raw.endsOn || "")) !== -1 ? String(raw.endsOn)
                : (num(raw.totalDoses) === "" ? "manual" : "doses");
   let total = "", endDate = "";
   if (endsOn === "doses") {
      total = Number(num(raw.totalDoses));
      if (num(raw.totalDoses) === "" || isNaN(total) || total < 1) throw apiError_("INVALID", "Enter how many doses, or choose another way for it to finish.");
      total = Math.round(total);
   } else if (endsOn === "date") {
      if (!raw.endDate) throw apiError_("INVALID", "Enter the date the course finishes.");
      endDate = apiParseDate_(String(raw.endDate).slice(0, 10));
   }
   if (!raw.startDate) throw apiError_("INVALID", "Enter the start date.");
   if (endDate && endDate < apiParseDate_(String(raw.startDate).slice(0, 10))) {
      throw apiError_("INVALID", "The finish date is before the start date.");
   }
   return {
      "Product ID": String(raw.productId || "").trim(),
      "Reason": String(raw.reason || "").replace(/\s+/g, " ").trim(),
      "Dose Amount": Math.round(amount * 1000) / 1000,
      "Dose Unit": apiTreatmentUnit_(unit, user),
      "Every Days": every,
      "Days Of Week": weekdays,
      "Ends On": endsOn,
      "Total Doses": total,
      "End Date": endDate,
      "Start Date": apiParseDate_(String(raw.startDate).slice(0, 10)),
      "Water Change": String(raw.waterChange || "").replace(/\s+/g, " ").trim(),
      "Remove Carbon": raw.removeCarbon === true || String(raw.removeCarbon).toUpperCase() === "TRUE",
      "Notes": String(raw.notes || "").trim()
   };
}

// "1,3,5" from whatever the app sent: a list, a comma string, or day names.
// Mon=1 … Sun=7, sorted, no repeats.
function apiCleanWeekdays_(raw) {
   const names = TRT_CONFIG.weekdayNames;
   const parts = Array.isArray(raw) ? raw : String(raw === undefined || raw === null ? "" : raw).split(",");
   const seen = {};
   parts.forEach(function (p) {
      const v = String(p).trim();
      if (!v) return;
      let n = Number(v);
      if (!n || isNaN(n)) {
         const i = names.map(function (x) { return x.toLowerCase(); }).indexOf(v.slice(0, 3).toLowerCase());
         n = i === -1 ? 0 : i + 1;
      }
      if (n >= 1 && n <= 7) seen[n] = true;
   });
   return Object.keys(seen).map(Number).sort(function (a, b) { return a - b; }).join(",");
}

// "Mon, Wed, Fri" for a stored "1,3,5".
function apiWeekdayLabel_(stored) {
   const names = TRT_CONFIG.weekdayNames;
   return String(stored || "").split(",").filter(String)
      .map(function (n) { return names[Number(n) - 1] || ""; }).filter(String).join(", ");
}

// When the next dose is due, or "" when the course has no more to give.
// It counts from the last dose actually given, not from the calendar: a course
// dosed this morning is due next time round, not still due today.
function apiNextDoseDate_(rec, doseCount, lastDose, today) {
   if (String(rec["Status"]) !== "Active") return "";
   const start = rec["Start Date"] instanceof Date ? rec["Start Date"] : new Date(rec["Start Date"]);
   if (isNaN(start.getTime())) return "";
   const ends = String(rec["Ends On"] || (rec["Total Doses"] === "" ? "manual" : "doses"));
   if (ends === "doses" && rec["Total Doses"] !== "" && doseCount >= Number(rec["Total Doses"])) return "";
   const now = today || new Date();
   const midnight = function (d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
   const last = lastDose ? (lastDose instanceof Date ? lastDose : new Date(lastDose)) : null;
   const lastDay = last && !isNaN(last.getTime()) ? midnight(last) : null;
   let next;
   if (String(rec["Days Of Week"] || "").trim()) {
      // Mon=1 … Sun=7, which is getDay() with Sunday moved to the end.
      const want = {};
      String(rec["Days Of Week"]).split(",").forEach(function (n) { want[Number(n)] = true; });
      // After a dose, look strictly past that day; otherwise from today or the start.
      let d = lastDay ? new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1)
                      : midnight(now < start ? start : now);
      for (var i = 0; i < 14; i++) {
         const dow = d.getDay() === 0 ? 7 : d.getDay();
         if (want[dow]) { next = d; break; }
         d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      }
   } else {
      const every = Number(rec["Every Days"]) || 1;
      next = lastDay ? new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + every)
                     : midnight(start);
   }
   if (!next) return "";
   if (ends === "date" && rec["End Date"]) {
      const end = rec["End Date"] instanceof Date ? rec["End Date"] : new Date(rec["End Date"]);
      if (!isNaN(end.getTime()) && next > end) return "";
   }
   return Utilities.formatDate(next, apiSs_().getSpreadsheetTimeZone(), "yyyy-MM-dd");
}

// "5 mL every 2 day(s) × 6" or "5 mL on Mon, Wed, Fri until stopped".
function apiTreatmentHow_(v) {
   const when = String(v["Days Of Week"] || "").trim()
      ? "on " + apiWeekdayLabel_(v["Days Of Week"])
      : "every " + v["Every Days"] + " day(s)";
   const ends = String(v["Ends On"] || (v["Total Doses"] === "" ? "manual" : "doses"));
   const until = ends === "doses" ? " × " + v["Total Doses"]
               : ends === "date" ? " until " + apiDateText_(v["End Date"])
               : " until stopped";
   return v["Dose Amount"] + " " + v["Dose Unit"] + " " + when + until;
}

function apiDateText_(d) {
   if (!d) return "";
   const date = d instanceof Date ? d : new Date(d);
   return isNaN(date.getTime()) ? String(d) : Utilities.formatDate(date, apiSs_().getSpreadsheetTimeZone(), "yyyy-MM-dd");
}

// The dose unit as spelled on the Dose Unit list; an Admin's new unit is added to it.
function apiTreatmentUnit_(unit, user) {
   const list = apiReadLists_(apiSs_())[TRT_CONFIG.unitList] || [];
   const hit = list.find(o => String(o).toLowerCase() === unit.toLowerCase());
   if (hit !== undefined) return hit;
   if (user && apiCan_(user, "manageLists")) return apiEnsureLookupValue_(TRT_CONFIG.unitList, unit, user);
   if (list.length) throw apiError_("INVALID", "Dose unit must be one of: " + list.join(", ") + ".");
   return unit;
}

// req: { tankId, productId, reason, doseAmount, doseUnit, everyDays, totalDoses, startDate, waterChange, removeCarbon, notes }
function apiAddTreatment_(req, user) {
   apiRequireTankEdit_(user, String(req.tankId || "").trim());
   const values = apiCleanTreatment_(req, user);
   const med = apiFindById_("medications", values["Product ID"]);
   if (!med) throw apiError_("INVALID", "Choose a medication or supplement.");
   const sheet = apiTreatmentsSheet_();
   const id = apiNextPriceId_(apiReadTreatments_(), "Treatment ID", TRT_CONFIG.prefix);
   const row = Object.assign({ "Treatment ID": id, "Tank ID": req.tankId }, values,
                             { "Status": "Active", "Started By": apiWho_(user), "Started At": new Date(), "Ended At": "" });
   apiAppendRow_(sheet, row);
   apiLog_(user, "Add", TRT_CONFIG.sheetName, id, req.tankId + " / " + values["Product ID"] + " · " + apiTreatmentHow_(values));
   return { added: id };
}

// req: { id, ...the same fields }
function apiUpdateTreatment_(req, user) {
   const rec = apiReadTreatments_().find(r => r["Treatment ID"] === req.id);
   if (!rec) throw apiError_("NOT_FOUND", "That treatment no longer exists.");
   apiRequireTankEdit_(user, rec["Tank ID"]);
   const values = apiCleanTreatment_(Object.assign({ productId: rec["Product ID"] }, req), user);
   delete values["Product ID"];   // the medication is fixed once the course has started
   const changes = apiWriteChanges_(apiTreatmentsSheet_(), rec._row, rec, values);
   if (changes.length) apiLog_(user, "Edit", TRT_CONFIG.sheetName, rec["Treatment ID"], changes.join("; "));
   return { updated: changes.length };
}

// req: { id, status } — Stopped, Completed or back to Active.
function apiSetTreatmentStatus_(req, user) {
   const rec = apiReadTreatments_().find(r => r["Treatment ID"] === req.id);
   if (!rec) throw apiError_("NOT_FOUND", "That treatment no longer exists.");
   apiRequireTankEdit_(user, rec["Tank ID"]);
   const status = TRT_CONFIG.statuses.indexOf(String(req.status)) !== -1 ? String(req.status) : "";
   if (!status) throw apiError_("INVALID", "Status must be one of: " + TRT_CONFIG.statuses.join(", ") + ".");
   const changes = apiWriteChanges_(apiTreatmentsSheet_(), rec._row, rec,
                                    { "Status": status, "Ended At": status === "Active" ? "" : new Date() });
   if (changes.length) apiLog_(user, "Edit", TRT_CONFIG.sheetName, rec["Treatment ID"], changes.join("; "));
   return { updated: changes.length };
}

// req: { id } — the course and every dose logged on it (permanent).
function apiDeleteTreatment_(req, user) {
   const rec = apiReadTreatments_().find(r => r["Treatment ID"] === req.id);
   if (!rec) throw apiError_("NOT_FOUND", "That treatment no longer exists.");
   apiRequireTankEdit_(user, rec["Tank ID"]);
   const doses = apiDeleteRowsWhere_(apiTabOrNull_(TRT_CONFIG.dosesSheetName), "Treatment ID", v => String(v).trim() === rec["Treatment ID"]).count;
   apiDeleteRowsWhere_(apiTreatmentsSheet_(), "Treatment ID", v => String(v).trim() === rec["Treatment ID"]);
   apiLog_(user, "Delete", TRT_CONFIG.sheetName, rec["Treatment ID"],
           rec["Tank ID"] + " / " + rec["Product ID"] + " — also deleted " + doses + " dose" + (doses === 1 ? "" : "s"));
   return { deleted: rec["Treatment ID"], doses: doses };
}

// A dose given on its own, with no course behind it — "I dosed Prime today".
// The row goes on the same Treatment Doses tab with Treatment ID left blank,
// so one-off doses sit in the same history as course doses without inventing
// a course that was never really run.
// req: { tankId, productId, doseAmount, doseUnit, givenAt?, notes? }
function apiLogOneOffDose_(req, user) {
   const tankId = String(req.tankId || "").trim();
   apiRequireTankEdit_(user, tankId);
   const productId = String(req.productId || "").trim();
   const med = apiFindById_("medications", productId);
   if (!med) throw apiError_("INVALID", "Choose a medication or supplement.");
   const amount = String(req.doseAmount === undefined ? "" : req.doseAmount).replace(/[,\s]/g, "");
   if (amount === "" || isNaN(Number(amount)) || Number(amount) <= 0) throw apiError_("INVALID", "Enter the dose as a number above 0, like 5.");
   const unit = String(req.doseUnit || "").replace(/\s+/g, " ").trim();
   if (!unit) throw apiError_("INVALID", "Choose or type a dose unit, like mL.");
   const given = req.givenAt ? apiParseDateTime_(req.givenAt) : new Date();
   const id = apiNextPriceId_(apiReadTreatmentDoses_(), "Dose ID", TRT_CONFIG.dosePrefix);
   apiAppendRow_(apiTreatmentDosesSheet_(), {
      "Dose ID": id, "Treatment ID": "", "Tank ID": tankId, "Product ID": productId,
      "Dose No": "", "Dose Amount": Number(amount), "Dose Unit": apiTreatmentUnit_(unit, user),
      "Given At": given, "Given By": apiWho_(user), "Notes": String(req.notes || "").trim()
   });
   apiLog_(user, "Log dose", TRT_CONFIG.dosesSheetName, id,
           tankId + " / " + productId + " \u00b7 one-off \u00b7 " + amount + " " + unit);
   return { doseId: id, oneOff: true };
}

// req: { treatmentId, givenAt, doseAmount?, doseUnit?, notes? }
function apiLogDose_(req, user) {
   const rec = apiReadTreatments_().find(r => r["Treatment ID"] === req.treatmentId);
   if (!rec) throw apiError_("NOT_FOUND", "That treatment no longer exists.");
   apiRequireTankEdit_(user, rec["Tank ID"]);
   if (String(rec["Status"]) !== "Active") throw apiError_("INVALID", "That treatment isn't running. Start it again to log more doses.");
   const given = req.givenAt ? apiParseDateTime_(req.givenAt) : new Date();
   const amount = String(req.doseAmount === undefined || req.doseAmount === "" ? rec["Dose Amount"] : req.doseAmount).replace(/[,\s]/g, "");
   if (isNaN(Number(amount)) || Number(amount) <= 0) throw apiError_("INVALID", "The dose must be a number above 0.");
   const doses = apiReadTreatmentDoses_().filter(d => d["Treatment ID"] === rec["Treatment ID"]);
   const no = doses.length + 1;
   const id = apiNextPriceId_(apiReadTreatmentDoses_(), "Dose ID", TRT_CONFIG.dosePrefix);
   apiAppendRow_(apiTreatmentDosesSheet_(), {
      "Dose ID": id, "Treatment ID": rec["Treatment ID"], "Tank ID": rec["Tank ID"], "Product ID": rec["Product ID"],
      "Dose No": no, "Dose Amount": Number(amount), "Dose Unit": req.doseUnit ? apiTreatmentUnit_(String(req.doseUnit).trim(), user) : rec["Dose Unit"],
      "Given At": given, "Given By": apiWho_(user), "Notes": String(req.notes || "").trim()
   });
   apiLog_(user, "Log dose", TRT_CONFIG.dosesSheetName, id, rec["Treatment ID"] + " · dose " + no + " · " + amount + " " + rec["Dose Unit"]);
   // A course finishes when its last dose is given, or when its end date has passed.
   let finished = false;
   const ends = String(rec["Ends On"] || (rec["Total Doses"] === "" ? "manual" : "doses"));
   let why = "";
   if (ends === "doses" && rec["Total Doses"] !== "" && no >= Number(rec["Total Doses"])) why = "last dose given";
   else if (ends === "date" && !apiNextDoseDate_(rec, no, given)) why = "past its finish date";
   if (why) {
      apiWriteChanges_(apiTreatmentsSheet_(), rec._row, rec, { "Status": "Completed", "Ended At": new Date() });
      apiLog_(user, "Edit", TRT_CONFIG.sheetName, rec["Treatment ID"], "Status: Active → Completed (" + why + ")");
      finished = true;
   }
   return { doseId: id, doseNo: no, finished: finished };
}

// req: { doseId, givenAt?, doseAmount?, notes? }
function apiUpdateDose_(req, user) {
   const d = apiReadTreatmentDoses_().find(x => x["Dose ID"] === req.doseId);
   if (!d) throw apiError_("NOT_FOUND", "That dose no longer exists.");
   apiRequireTankEdit_(user, d["Tank ID"]);
   const values = {};
   if (req.givenAt) values["Given At"] = apiParseDateTime_(req.givenAt);
   if (req.doseAmount !== undefined && req.doseAmount !== "") {
      const a = String(req.doseAmount).replace(/[,\s]/g, "");
      if (isNaN(Number(a)) || Number(a) <= 0) throw apiError_("INVALID", "The dose must be a number above 0.");
      values["Dose Amount"] = Number(a);
   }
   if (req.notes !== undefined) values["Notes"] = String(req.notes || "").trim();
   const changes = apiWriteChanges_(apiTreatmentDosesSheet_(), d._row, d, values);
   if (changes.length) apiLog_(user, "Edit", TRT_CONFIG.dosesSheetName, d["Dose ID"], changes.join("; "));
   return { updated: changes.length };
}

// req: { doseId } — removes the dose and renumbers the ones after it.
function apiDeleteDose_(req, user) {
   const all = apiReadTreatmentDoses_();
   const d = all.find(x => x["Dose ID"] === req.doseId);
   if (!d) throw apiError_("NOT_FOUND", "That dose no longer exists.");
   apiRequireTankEdit_(user, d["Tank ID"]);
   const sheet = apiTreatmentDosesSheet_();
   apiDeleteRowsWhere_(sheet, "Dose ID", v => String(v).trim() === d["Dose ID"]);
   apiReadTreatmentDoses_().filter(x => x["Treatment ID"] === d["Treatment ID"])
      .sort((a, b) => Number(a["Dose No"]) - Number(b["Dose No"]))
      .forEach((x, i) => { if (Number(x["Dose No"]) !== i + 1) apiWriteChanges_(sheet, x._row, x, { "Dose No": i + 1 }); });
   apiLog_(user, "Delete", TRT_CONFIG.dosesSheetName, d["Dose ID"], d["Treatment ID"] + " · dose " + d["Dose No"]);
   // A finished course with a dose removed is running again.
   const rec = apiReadTreatments_().find(r => r["Treatment ID"] === d["Treatment ID"]);
   if (rec && String(rec["Status"]) === "Completed" && rec["Total Doses"] !== "" &&
       apiReadTreatmentDoses_().filter(x => x["Treatment ID"] === rec["Treatment ID"]).length < Number(rec["Total Doses"])) {
      apiWriteChanges_(apiTreatmentsSheet_(), rec._row, rec, { "Status": "Active", "Ended At": "" });
      apiLog_(user, "Edit", TRT_CONFIG.sheetName, rec["Treatment ID"], "Status: Completed → Active (a dose was removed)");
   }
   return { deleted: d["Dose ID"] };
}

// Removes every treatment and dose for a tank or medication (used when one is deleted).
function apiDeleteTreatmentsWhere_(header, id, user) {
   const is = v => String(v).trim() === id;
   const rows = apiReadTreatments_().filter(r => is(r[header]));
   const doseIds = {};
   rows.forEach(r => doseIds[r["Treatment ID"]] = true);
   const doses = apiDeleteRowsWhere_(apiTabOrNull_(TRT_CONFIG.dosesSheetName), "Treatment ID", v => !!doseIds[String(v).trim()]).count +
                 apiDeleteRowsWhere_(apiTabOrNull_(TRT_CONFIG.dosesSheetName), header, is).count;
   const gone = apiDeleteRowsWhere_(apiTabOrNull_(TRT_CONFIG.sheetName), header, is).count;
   return gone + doses;
}


// ------------------------------------------------------------
// Stock (medications, food and typed price-tracker items)
// ------------------------------------------------------------

// Record types that keep a stock status.
const STOCK_TABLES = ["medications", "foods"];

// "Ordered" joined the Stock Status list later: added once, and never again
// (so turning it off on the Dropdown lists screen sticks).
function apiSeedOrderedStatus_() {
   const props = PropertiesService.getScriptProperties();
   if (props.getProperty("stockOrderedSeeded") === "done") return;
   const rows = apiReadLookups_().filter(r => r.type === TRT_CONFIG.stockList);
   if (rows.length && !rows.some(r => /^ordered$/i.test(String(r.value).trim()))) {
      apiEnsureLookupValue_(TRT_CONFIG.stockList, "Ordered", { id: "", email: "", name: "Setup", role: "Admin", tanks: [] });
   }
   props.setProperty("stockOrderedSeeded", "done");
}

// req: { items: [{ recordId } | { priceItemId }], stock } -> sets them all at once
// (the Need to order screen ticks several and presses one button).
function apiSetStockMany_(req, user) {
   const items = Array.isArray(req.items) ? req.items.slice(0, 200) : [];
   if (!items.length) throw apiError_("INVALID", "Tick at least one item.");
   let updated = 0;
   const failed = [];
   items.forEach(it => {
      try {
         const one = apiSetStock_({ recordId: it.recordId, priceItemId: it.priceItemId, stock: req.stock }, user);
         updated += one.updated || 0;
      } catch (e) { failed.push(String(it.recordId || it.priceItemId || "?")); }
   });
   return { updated: updated, failed: failed };
}

// req: { recordId } or { priceItemId }, plus { stock }
function apiSetStock_(req, user) {
   apiRequirePrices_(user);   // admins and editors
   const stock = String(req.stock || "").replace(/\s+/g, " ").trim();
   const list = apiReadLists_(apiSs_())[TRT_CONFIG.stockList] || [];
   const value = stock === "" ? "" : (list.find(o => String(o).toLowerCase() === stock.toLowerCase()) ||
      (apiCan_(user, "manageLists") ? apiEnsureLookupValue_(TRT_CONFIG.stockList, stock, user) : null));
   if (value === null) throw apiError_("INVALID", "Stock must be one of: " + list.join(", ") + ".");
   if (req.priceItemId) {
      const rec = apiReadPriceItems_().find(r => r["Price Item ID"] === req.priceItemId);
      if (!rec) throw apiError_("NOT_FOUND", "That item is no longer in the price tracker.");
      if (rec["Record ID"]) return apiSetStock_({ recordId: rec["Record ID"], stock: value }, user);
      const changes = apiWriteChanges_(apiPriceItemsSheet_(), rec._row, rec, { "Stock": value });
      if (changes.length) apiLog_(user, "Edit", PRICE_CONFIG.itemsSheet, rec["Price Item ID"], changes.join("; "));
      return { updated: changes.length };
   }
   const id = String(req.recordId || "").trim();
   let table = "", rec = null;
   STOCK_TABLES.forEach(t => { if (!rec) { const r = apiFindById_(t, id); if (r) { table = t; rec = r; } } });
   if (!rec) throw apiError_("INVALID", "Stock is kept for medications, food and typed price-tracker items.");
   const sheet = apiSheet_(API_TABLES[table].sheetKey);
   apiEnsureColumn_(sheet, "Stock");
   const changes = apiWriteChanges_(sheet, rec._row, rec, { "Stock": value });
   if (changes.length) apiLog_(user, "Edit", API_TABLES[table].label, id, changes.join("; "));
   return { updated: changes.length };
}

// Adds a column to the end of a tab if it isn't there yet.
function apiEnsureColumn_(sheet, header) {
   const last = Math.max(sheet.getLastColumn(), 1);
   const have = sheet.getRange(1, 1, 1, last).getValues()[0].map(h => String(h).trim());
   if (have.indexOf(header) !== -1) return have.indexOf(header) + 1;
   // A tab trimmed to exactly its columns has no spare one to write in.
   if (sheet.getMaxColumns() <= last) sheet.insertColumnAfter(last);
   sheet.getRange(1, last + 1).setValue(header).setFontWeight("bold").setBackground("#d9d9d9");
   return last + 1;
}

// A receipt line for a medication, a food or a typed price item marks it as on hand (ReceiptLines.gs).
function apiStockOnHandFromReceipt_(info, user) {
   const list = apiReadLists_(apiSs_())[TRT_CONFIG.stockList] || [];
   const onHand = list.find(o => /on hand/i.test(String(o)));
   if (!onHand) return "";
   try {
      if (info.recordId) {
         let rec = null;
         STOCK_TABLES.forEach(t => { if (!rec) rec = apiFindById_(t, info.recordId); });
         if (!rec || String(rec["Stock"] || "") === onHand) return "";
         apiSetStock_({ recordId: info.recordId, stock: onHand }, user);
         return info.name || info.recordId;
      }
      if (info.priceItemId) {
         const rec = apiReadPriceItems_().find(r => r["Price Item ID"] === info.priceItemId);
         if (!rec || rec["Record ID"] || String(rec["Stock"] || "") === onHand) return "";
         apiSetStock_({ priceItemId: info.priceItemId, stock: onHand }, user);
         return info.name || info.priceItemId;
      }
   } catch (e) { /* stock is a convenience: never block the receipt */ }
   return "";
}
