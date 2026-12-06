// ============================================================
// AYERS AQUARIUMS - ACTUAL WATER VOLUME
//
// The Tanks tab's "Volume (gal)" is the RATED size of the glass box and never
// changes. What a tank actually holds is smaller - substrate, rocks, driftwood
// and plants all displace water - and it moves over the tank's life: a rescape
// can shift it by several gallons in an afternoon.
//
// Water changes and dosing must use the real number, so this tab records it.
// It is append-only: one row per change, each with the date it became true.
// A single editable field would have been simpler, but overwriting it would
// make every past water change and dose silently re-read against a volume
// that was not true when it happened - which is the opposite of a record.
//
// The two lookups below are the whole point of the file:
//   apiTankVolumeOn_(tankId, date)  - what the tank held on that date
//   apiTankVolumeNow_(tankId)       - what it holds today
// Both fall back to the rated volume, and say so, when nothing is recorded.
// ============================================================

const TV_CONFIG = {
   sheetName: "Tank Volumes",
   prefix: "TV-",
   headers: ["Volume ID", "Tank ID", "Effective From", "Actual Volume (gal)", "Rated Volume (gal)",
             "How", "Reason", "Notes", "Recorded By", "Recorded At", "Status"],
   // How the number was arrived at. Free text is refused so the column stays sortable.
   hows: ["Estimated", "Measured on refill", "Calculated"],
   widths: { 3: 120, 6: 150, 7: 280, 8: 300, 9: 200 },
   formats: { "C2:C": "m/d/yyyy", "J2:J": "m/d/yyyy h:mm am/pm" },
   // A volume change is usually a rescape, so it also lands on the tank's
   // maintenance timeline under this type (added to the list on first use).
   noteType: "Volume change"
};


// ------------------------------------------------------------
// Tab
// ------------------------------------------------------------

// apiPriceTab_ (Prices.gs) makes the tab, and adds any column a later release
// introduces, so a new field is never silently dropped on write.
function apiVolumesSheet_() {
   return apiPriceTab_(TV_CONFIG.sheetName, TV_CONFIG.headers, TV_CONFIG.widths, TV_CONFIG.formats);
}

// Every row, newest effective date first. Dates come back as yyyy-MM-dd text,
// which sorts and compares correctly as a string.
function apiReadTankVolumes_() {
   return apiReadPriceTab_(TV_CONFIG.sheetName, "Volume ID")
      .sort((a, b) => String(b["Effective From"]).localeCompare(String(a["Effective From"])));
}


// ------------------------------------------------------------
// The lookups
// ------------------------------------------------------------

// The rated size from the Tanks tab, or 0 when it isn't set.
function apiRatedVolume_(tankId) {
   const tank = apiFindById_("tanks", tankId);
   if (!tank) return 0;
   const n = Number(String(tank["Volume (gal)"] || "").replace(/,/g, ""));
   return isNaN(n) ? 0 : n;
}

// What the tank held on a given date (yyyy-MM-dd, or a Date).
// Returns { gallons, rated, effectiveFrom, source } where source is:
//   "actual" - a recorded volume was in effect that day
//   "rated"  - nothing recorded by then, so the rated size is standing in
//   "none"   - no rated size either, so there is no number to work with
// Pass `rows` when calling in a loop, so the tab is read once rather than per row.
function apiTankVolumeOn_(tankId, when, rows) {
   const rated = apiRatedVolume_(tankId);
   const day = when instanceof Date
      ? Utilities.formatDate(when, apiSs_().getSpreadsheetTimeZone(), "yyyy-MM-dd")
      : String(when || "").slice(0, 10);
   const all = rows || apiReadTankVolumes_();

   // Already newest first, so the first row on or before the day is the one in effect.
   // A row dated in the future is correctly skipped for an earlier event.
   const hit = all.find(r =>
      r["Tank ID"] === tankId &&
      r["Status"] !== "Retired" &&
      String(r["Effective From"] || "") !== "" &&
      String(r["Effective From"]).slice(0, 10) <= day);

   if (!hit) return { gallons: rated, rated: rated, effectiveFrom: "", source: rated ? "rated" : "none" };

   const gal = Number(String(hit["Actual Volume (gal)"] || "").replace(/,/g, ""));
   if (isNaN(gal) || gal <= 0) return { gallons: rated, rated: rated, effectiveFrom: "", source: rated ? "rated" : "none" };
   return { gallons: gal, rated: rated, effectiveFrom: String(hit["Effective From"]).slice(0, 10), source: "actual" };
}

// What the tank holds today.
function apiTankVolumeNow_(tankId, rows) {
   return apiTankVolumeOn_(tankId, new Date(), rows);
}


// ------------------------------------------------------------
// Bootstrap
// ------------------------------------------------------------

// Every row goes to the app, so the client can work out a volume for any date
// without another request - the same way treatments and water tests travel.
function apiVolumesBootstrap_(user) {
   return {
      tankVolumes: apiReadTankVolumes_(),
      tankVolumeHows: TV_CONFIG.hows
   };
}


// ------------------------------------------------------------
// Write
// req: { tankId, effectiveFrom, gallons, how, reason, notes }
// ------------------------------------------------------------

function apiAddTankVolume_(req, user) {
   const tankId = String(req.tankId || "").trim();
   const tank = apiFindById_("tanks", tankId);
   if (!tank) throw apiError_("INVALID", "Choose a tank.");
   // Same rule as the items in a tank: admins anywhere, editors and data entry
   // in the tanks assigned to them. Viewers can log a test but not reshape a tank.
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't change tank volumes.");
   if (!apiCanLogTank_(user, tankId)) throw apiError_("FORBIDDEN", "You can't change the volume of that tank.");

   const values = apiCleanTankVolume_(req, tankId);
   const sheet = apiVolumesSheet_();
   const rows = apiReadPriceTab_(TV_CONFIG.sheetName, "Volume ID");
   const id = apiNextSeqId_(rows, "Volume ID", TV_CONFIG.prefix);

   apiAppendRow_(sheet, Object.assign({ "Volume ID": id }, values, {
      "Rated Volume (gal)": apiRatedVolume_(tankId),
      "Recorded By": apiWho_(user),
      "Recorded At": new Date(),
      "Status": "Active"
   }));

   apiLog_(user, "Add", TV_CONFIG.sheetName, id + " / " + tankId,
           apiDescribe_({ "Effective From": values["Effective From"],
                          "Actual Volume (gal)": values["Actual Volume (gal)"],
                          "How": values["How"], "Reason": values["Reason"] }));

   const note = apiVolumeMaintNote_(values, tankId, user);
   return { id: id, note: note };
}

// Puts the change on the tank's maintenance timeline too, so a rescape shows up
// where the rest of the tank's history lives. Best effort only: a note that
// can't be written must never cost the volume row that was just saved.
function apiVolumeMaintNote_(values, tankId, user) {
   try {
      const when = values["Effective From"] instanceof Date
         ? Utilities.formatDate(values["Effective From"], apiSs_().getSpreadsheetTimeZone(), "yyyy-MM-dd")
         : String(values["Effective From"]).slice(0, 10);
      const summary = "Water volume set to " + values["Actual Volume (gal)"] + " gal" +
                      (values["Reason"] ? " - " + values["Reason"] : "");
      // The type is added to the Maintenance Type list the first time one of these
      // is written; if that isn't allowed, fall back to a type that always exists.
      const types = apiMaintNoteTypes_();
      const known = types.find(t => t.toLowerCase() === TV_CONFIG.noteType.toLowerCase());
      const type = known || (apiCan_(user, "manageLists") ? TV_CONFIG.noteType
                           : (types.find(t => t.toLowerCase() === "other") || types[0]));
      if (!type) return "";
      const res = apiAddMaintNote_({ tankId: tankId, type: type, summary: summary,
                                     notes: values["Notes"] || "", doneAt: when }, user);
      return res && res.id ? res.id : "";
   } catch (e) {
      console.warn("Volume maintenance note failed: " + e);
      return "";
   }
}

// A row typed wrong is retired, never deleted, so the history stays honest.
// req: { id, restore? }
function apiRetireTankVolume_(req, user) {
   const sheet = apiVolumesSheet_();
   const rows = apiReadPriceTab_(TV_CONFIG.sheetName, "Volume ID");
   const rec = rows.find(r => r["Volume ID"] === String(req.id || "").trim());
   if (!rec) throw apiError_("NOT_FOUND", "That volume entry no longer exists.");
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't change tank volumes.");
   if (!apiCanLogTank_(user, rec["Tank ID"])) throw apiError_("FORBIDDEN", "You can't change the volume of that tank.");

   const want = req.restore ? "Active" : "Retired";
   if (rec["Status"] === want) return { id: rec["Volume ID"], status: want };

   apiWriteChanges_(sheet, rec._row, rec, { "Status": want });
   apiLog_(user, "Edit", TV_CONFIG.sheetName, rec["Volume ID"] + " / " + rec["Tank ID"], want);
   return { id: rec["Volume ID"], status: want };
}

// Checks and converts what the app sent.
function apiCleanTankVolume_(req, tankId) {
   const out = { "Tank ID": tankId };

   // Effective From is a date you choose, not the date you typed it in, so a
   // change noticed three weeks late is still recorded on the day it happened.
   const from = String(req.effectiveFrom || "").slice(0, 10);
   if (!from) throw apiError_("INVALID", "Say what date this volume became true.");
   out["Effective From"] = apiParseDate_(from);

   const gal = Number(String(req.gallons || "").replace(/,/g, ""));
   if (isNaN(gal) || gal <= 0) throw apiError_("INVALID", "Actual volume must be more than 0 gallons.");
   const rated = apiRatedVolume_(tankId);
   // More water than the box holds is a typo every time, so it's refused rather than stored.
   if (rated && gal > rated) {
      throw apiError_("INVALID", "That's more than the tank's rated " + rated + " gal. Check the number.");
   }
   out["Actual Volume (gal)"] = gal;

   const how = String(req.how || "").trim();
   out["How"] = TV_CONFIG.hows.find(h => h.toLowerCase() === how.toLowerCase()) || TV_CONFIG.hows[0];
   out["Reason"] = String(req.reason || "").replace(/\s+/g, " ").trim().slice(0, 200);
   out["Notes"] = String(req.notes || "").trim();
   return out;
}
