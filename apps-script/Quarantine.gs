// ============================================================
// AYERS AQUARIUMS - QUARANTINE
//
// A stay carries a batch of fish from the day it arrives to the day it leaves.
// Fish arrive in batches, so a stay is a batch with a count rather than one row
// per fish - but a batch rarely leaves as a batch. Six rainbowfish can end up
// four in TK-1 Main, one in TK-3 Jasper and one dead, so how a stay ENDS lives
// in its own tab: one outcome row per group, each with its own count.
// A stay closes once its outcomes add up to the number that went in.
//
// Fish in quarantine are real fish in a real tank, so starting a stay writes
// the Tank Assignment too and they count in that tank's stocking.
//
// Medication goes in the water, so it treats the TANK. The course belongs to
// the tank and a stay points at it (Quarantine.Treatments.gs), which is what
// stops a second course being created for a tank already being dosed.
// ============================================================

const QT_CONFIG = {
   sheetName: "Quarantine",
   prefix: "QT-",
   headers: ["Quarantine ID", "Tank ID", "Species ID", "Count", "Source", "From Tank ID",
             "Start Date", "Expected End", "Reason", "Stay Status", "Receipt ID", "Notes",
             "Recorded By", "Recorded At", "Status"],
   widths: { 5: 160, 12: 300 },
   formats: { "G2:G": "m/d/yyyy", "H2:H": "m/d/yyyy", "N2:N": "m/d/yyyy h:mm am/pm" },
   // The usual holding tank. Any tank is allowed - a sick fish sometimes sits in
   // a spare - but this is what the form offers first.
   defaultTank: "TK-11",
   defaultDays: 14,
   reasonList: "Quarantine Reason",
   reasons: ["New arrival", "Illness", "Injury", "Observation"],
   dispositionList: "Quarantine Disposition",
   // "In quarantine" is not here: that is the stay being open, not a way of ending.
   dispositions: ["Moved to a tank", "Died", "Euthanised", "Returned to store", "Rehomed"],
   movedTo: "Moved to a tank"
};

const QO_CONFIG = {
   sheetName: "Quarantine Outcomes",
   prefix: "QO-",
   headers: ["Outcome ID", "Quarantine ID", "Count", "Disposition", "Moved To", "Happened On",
             "Notes", "Recorded By", "Recorded At", "Status"],
   widths: { 7: 300 },
   formats: { "F2:F": "m/d/yyyy", "I2:I": "m/d/yyyy h:mm am/pm" }
};

// Medication goes in the water, so it treats the TANK, not a fish. A course
// belongs to the tank and stays there; this table only records which stays it
// was meant for, which is what stops a second course being started for a tank
// that is already being dosed. Retiring a link never touches the course.
const QX_CONFIG = {
   sheetName: "Quarantine Treatments",
   prefix: "QX-",
   headers: ["Link ID", "Quarantine ID", "Treatment ID", "Linked On", "Linked By", "Notes", "Status"],
   widths: { 6: 300 },
   formats: { "D2:D": "m/d/yyyy h:mm am/pm" }
};

// What you saw on a given day. The point of a quarantine is watching, so the
// watching is the record: an appetite, anything worth noting, and a flag for
// the days that worried you - those are what you reread before letting fish out.
const QN_CONFIG = {
   sheetName: "Quarantine Observations",
   prefix: "QN-",
   headers: ["Observation ID", "Quarantine ID", "Observed On", "Appetite", "Concern",
             "Notes", "Recorded By", "Recorded At", "Status"],
   widths: { 6: 320 },
   formats: { "C2:C": "m/d/yyyy", "H2:H": "m/d/yyyy h:mm am/pm" },
   appetiteList: "Quarantine Appetite",
   appetites: ["Eating well", "Picking", "Not eating", "Not fed"]
};


// ------------------------------------------------------------
// Tabs and lists
// ------------------------------------------------------------

function apiQuarantineSheet_() {
   return apiPriceTab_(QT_CONFIG.sheetName, QT_CONFIG.headers, QT_CONFIG.widths, QT_CONFIG.formats);
}

function apiOutcomesSheet_() {
   return apiPriceTab_(QO_CONFIG.sheetName, QO_CONFIG.headers, QO_CONFIG.widths, QO_CONFIG.formats);
}

function apiQuarantineTreatmentsSheet_() {
   return apiPriceTab_(QX_CONFIG.sheetName, QX_CONFIG.headers, QX_CONFIG.widths, QX_CONFIG.formats);
}

function apiObservationsSheet_() {
   return apiPriceTab_(QN_CONFIG.sheetName, QN_CONFIG.headers, QN_CONFIG.widths, QN_CONFIG.formats);
}

// Puts the starting options on the Lookups tab, only where that list is empty,
// so anything renamed or retired in the app is left alone.
function apiSeedQuarantineLists_() {
   const have = apiReadLookups_();
   const system = { id: "", email: "", name: "Setup", role: "Admin", tanks: [] };
   [[QT_CONFIG.reasonList, QT_CONFIG.reasons], [QT_CONFIG.dispositionList, QT_CONFIG.dispositions],
    [QN_CONFIG.appetiteList, QN_CONFIG.appetites]]
      .forEach(function (pair) {
         if (have.some(function (r) { return r.type === pair[0]; })) return;
         pair[1].forEach(function (v) { apiEnsureLookupValue_(pair[0], v, system); });
      });
}

function apiQuarantineOptions_(type, fallback) {
   const vals = apiReadLookups_().filter(function (r) { return r.type === type && !r.inactive; })
                                 .map(function (r) { return r.value; });
   return vals.length ? vals : fallback;
}


// ------------------------------------------------------------
// Reading
// ------------------------------------------------------------

function apiReadQuarantine_() {
   return apiReadPriceTab_(QT_CONFIG.sheetName, "Quarantine ID");
}

function apiReadOutcomes_() {
   return apiReadPriceTab_(QO_CONFIG.sheetName, "Outcome ID");
}

function apiReadQuarantineTreatments_() {
   return apiReadPriceTab_(QX_CONFIG.sheetName, "Link ID");
}

function apiReadObservations_() {
   return apiReadPriceTab_(QN_CONFIG.sheetName, "Observation ID");
}

// The live links for one course. Used to warn that a dose change reaches more
// than the stay in front of you, and that ending a stay leaves the course running.
function apiTreatmentStays_(treatmentId, links, stays) {
   const live = (links || apiReadQuarantineTreatments_())
      .filter(function (x) { return x["Treatment ID"] === treatmentId && x["Status"] !== "Retired"; });
   const byId = {};
   (stays || apiReadQuarantine_()).forEach(function (s) { byId[s["Quarantine ID"]] = s; });
   return live.map(function (x) { return byId[x["Quarantine ID"]]; })
              .filter(function (s) { return !!s; });
}

// How many of a stay's fish are already accounted for.
function apiOutcomeCount_(quarantineId, outcomes) {
   return (outcomes || apiReadOutcomes_())
      .filter(function (o) { return o["Quarantine ID"] === quarantineId && o["Status"] !== "Retired"; })
      .reduce(function (n, o) { return n + (Number(o["Count"]) || 0); }, 0);
}

function apiQuarantineBootstrap_(user) {
   apiSeedQuarantineLists_();
   return {
      quarantine: apiReadQuarantine_(),
      quarantineOutcomes: apiReadOutcomes_(),
      quarantineTreatments: apiReadQuarantineTreatments_(),
      quarantineObservations: apiReadObservations_(),
      quarantineAppetites: apiQuarantineOptions_(QN_CONFIG.appetiteList, QN_CONFIG.appetites),
      quarantineReasons: apiQuarantineOptions_(QT_CONFIG.reasonList, QT_CONFIG.reasons),
      quarantineDispositions: apiQuarantineOptions_(QT_CONFIG.dispositionList, QT_CONFIG.dispositions),
      quarantineDefaults: { tankId: QT_CONFIG.defaultTank, days: QT_CONFIG.defaultDays }
   };
}


// ------------------------------------------------------------
// Starting a stay
// req: { tankId, speciesId, newSpecies?: {commonName, ...}, count, source, fromTankId,
//        startDate, expectedEnd, reason, receiptId, notes }
// ------------------------------------------------------------

function apiStartQuarantine_(req, user) {
   const tankId = String(req.tankId || "").trim() || QT_CONFIG.defaultTank;
   if (!apiFindById_("tanks", tankId)) throw apiError_("INVALID", "Choose a tank to hold them in.");
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't start a quarantine.");
   if (!apiCanLogTank_(user, tankId)) throw apiError_("FORBIDDEN", "You can't work in that tank.");

   // The species list is where fish live, so a new arrival that isn't on it yet
   // is added here rather than making you leave and come back.
   const speciesId = apiQuarantineSpecies_(req, user);

   const count = Number(req.count);
   if (!count || count < 1) throw apiError_("INVALID", "How many fish went in?");

   const start = apiParseDate_(String(req.startDate || "").slice(0, 10) || apiTodayText_());
   const expected = String(req.expectedEnd || "").slice(0, 10)
      ? apiParseDate_(String(req.expectedEnd).slice(0, 10))
      : new Date(start.getFullYear(), start.getMonth(), start.getDate() + QT_CONFIG.defaultDays);
   if (expected < start) throw apiError_("INVALID", "The expected end can't be before the start.");

   const reasons = apiQuarantineOptions_(QT_CONFIG.reasonList, QT_CONFIG.reasons);
   const wantReason = String(req.reason || "").trim();
   const reason = reasons.filter(function (r) { return r.toLowerCase() === wantReason.toLowerCase(); })[0] || reasons[0];

   // Fish often come from another tank rather than a shop, so neither is required.
   const fromTank = String(req.fromTankId || "").trim();
   if (fromTank && !apiFindById_("tanks", fromTank)) throw apiError_("INVALID", "That source tank doesn't exist.");
   if (fromTank === tankId) throw apiError_("INVALID", "They can't come from the tank they're going into.");

   const sheet = apiQuarantineSheet_();
   const id = apiNextSeqId_(apiReadQuarantine_(), "Quarantine ID", QT_CONFIG.prefix);
   apiAppendRow_(sheet, {
      "Quarantine ID": id, "Tank ID": tankId, "Species ID": speciesId, "Count": count,
      "Source": String(req.source || "").trim(), "From Tank ID": fromTank,
      "Start Date": start, "Expected End": expected, "Reason": reason,
      "Stay Status": "Open", "Receipt ID": String(req.receiptId || "").trim(),
      "Notes": String(req.notes || "").trim(),
      "Recorded By": apiWho_(user), "Recorded At": new Date(), "Status": "Active"
   });

   // They are real fish in a real tank, so they show in its stocking from day one.
   const assigned = apiQuarantineAssign_(tankId, speciesId, start, "Quarantine " + id, user);

   apiLog_(user, "Add", QT_CONFIG.sheetName, id,
           apiTankLabel_(tankId) + ", " + count + " x " + apiSpeciesLabel_(speciesId) +
           ", " + reason + ", expected out " + apiDateText_(expected));
   return { id: id, speciesId: speciesId, assigned: assigned };
}

// Uses the species picked, or creates one when the fish isn't on the list yet.
function apiQuarantineSpecies_(req, user) {
   const picked = String(req.speciesId || "").trim();
   if (picked) {
      if (!apiFindById_("species", picked)) throw apiError_("INVALID", "That species doesn't exist.");
      return picked;
   }
   const fresh = req.newSpecies || {};
   const name = String(fresh.commonName || fresh["Common Name"] || "").trim();
   if (!name) throw apiError_("INVALID", "Pick a species, or give the name of a new one.");
   // Same route the Species screen uses, so it gets the same checks and log entry.
   const made = apiAdd_({ table: "species", values: Object.assign({}, fresh, { "Common Name": name }) }, user);
   return made.added.id;
}

// Puts the species in the tank, unless it is already there.
function apiQuarantineAssign_(tankId, itemId, when, note, user) {
   const already = apiReadTable_("assignments").rows.some(function (r) {
      return r["Tank ID"] === tankId && r["Item ID"] === itemId && r["Active"] === true && !r["Date Removed"];
   });
   if (already) return false;
   try {
      apiAddAssignments_({ tankId: tankId, itemIds: [itemId], dateAdded: apiDateText_(when), notes: note }, user);
      return true;
   } catch (e) {
      // A stocking row that can't be written must never cost the stay itself.
      console.warn("Quarantine assignment failed: " + e);
      return false;
   }
}


// ------------------------------------------------------------
// Ending some or all of a stay
// req: { quarantineId, count, disposition, movedTo, happenedOn, notes }
// ------------------------------------------------------------

function apiAddQuarantineOutcome_(req, user) {
   const stays = apiReadQuarantine_();
   const stay = stays.filter(function (s) { return s["Quarantine ID"] === String(req.quarantineId || "").trim(); })[0];
   if (!stay) throw apiError_("NOT_FOUND", "That quarantine no longer exists.");
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't change a quarantine.");
   if (!apiCanLogTank_(user, stay["Tank ID"])) throw apiError_("FORBIDDEN", "You can't work in that tank.");

   const outcomes = apiReadOutcomes_();
   const done = apiOutcomeCount_(stay["Quarantine ID"], outcomes);
   const total = Number(stay["Count"]) || 0;
   const left = total - done;
   const count = Number(req.count);
   if (!count || count < 1) throw apiError_("INVALID", "How many fish does this cover?");
   if (count > left) {
      throw apiError_("INVALID", "Only " + left + " of the " + total + " are still unaccounted for.");
   }

   const options = apiQuarantineOptions_(QT_CONFIG.dispositionList, QT_CONFIG.dispositions);
   const want = String(req.disposition || "").trim();
   const disposition = options.filter(function (o) { return o.toLowerCase() === want.toLowerCase(); })[0];
   if (!disposition) throw apiError_("INVALID", "Say what happened to them.");

   const movedTo = String(req.movedTo || "").trim();
   const isMove = disposition.toLowerCase() === QT_CONFIG.movedTo.toLowerCase();
   if (isMove) {
      if (!movedTo) throw apiError_("INVALID", "Which tank did they move to?");
      if (!apiFindById_("tanks", movedTo)) throw apiError_("INVALID", "That tank doesn't exist.");
      if (movedTo === stay["Tank ID"]) throw apiError_("INVALID", "They're already in that tank.");
   } else if (movedTo) {
      throw apiError_("INVALID", "A tank only belongs on an outcome that moves them.");
   }

   const when = apiParseDate_(String(req.happenedOn || "").slice(0, 10) || apiTodayText_());
   const sheet = apiOutcomesSheet_();
   const id = apiNextSeqId_(outcomes, "Outcome ID", QO_CONFIG.prefix);
   apiAppendRow_(sheet, {
      "Outcome ID": id, "Quarantine ID": stay["Quarantine ID"], "Count": count,
      "Disposition": disposition, "Moved To": movedTo, "Happened On": when,
      "Notes": String(req.notes || "").trim(),
      "Recorded By": apiWho_(user), "Recorded At": new Date(), "Status": "Active"
   });

   if (isMove) apiQuarantineAssign_(movedTo, stay["Species ID"], when, "From quarantine " + stay["Quarantine ID"], user);

   // The stay closes only once every fish is accounted for.
   const nowDone = done + count;
   const closed = nowDone >= total;
   if (closed) apiCloseQuarantine_(stay, when, user);

   apiLog_(user, "Add", QO_CONFIG.sheetName, id + " / " + stay["Quarantine ID"],
           count + " x " + apiSpeciesLabel_(stay["Species ID"]) + ": " + disposition +
           (movedTo ? " -> " + apiTankLabel_(movedTo) : "") +
           ". " + nowDone + " of " + total + " accounted for" + (closed ? ", stay closed." : "."));
   return { id: id, accountedFor: nowDone, total: total, closed: closed,
            remaining: Math.max(total - nowDone, 0),
            // Closing a stay never stops a course: the tank is still being dosed,
            // and often still holds other fish. The screen says so instead.
            coursesLeftRunning: closed ? apiStayCourses_(stay) : [],
            carbonToReplace: closed ? apiStayCarbon_(stay) : [] };
}

// Courses on this stay that had you pull the carbon out. Carbon stays out for
// the whole course and is the easiest thing in the hobby to leave out for
// months, so closing a stay is the moment to say it.
function apiStayCarbon_(stay) {
   const links = apiReadQuarantineTreatments_().filter(function (x) {
      return x["Quarantine ID"] === stay["Quarantine ID"] && x["Status"] !== "Retired";
   });
   if (!links.length) return [];
   const courses = apiReadPriceTab_(TRT_CONFIG.sheetName, "Treatment ID");
   // Any linked course, finished or still going: a course that ended last week
   // is exactly the one whose carbon is still sitting on the bench.
   return links.map(function (x) {
      const c = courses.filter(function (t) { return t["Treatment ID"] === x["Treatment ID"]; })[0];
      if (!c || c["Remove Carbon"] !== true) return null;
      return { id: c["Treatment ID"], productId: c["Product ID"], tankId: c["Tank ID"],
               stillRunning: c["Status"] === "Active" };
   }).filter(function (c) { return !!c; });
}

// The courses attached to a stay that are still active, and whether each one is
// now attached to no other open stay - the case where ending the stay probably
// means the course is finished too.
function apiStayCourses_(stay) {
   const links = apiReadQuarantineTreatments_().filter(function (x) {
      return x["Quarantine ID"] === stay["Quarantine ID"] && x["Status"] !== "Retired";
   });
   if (!links.length) return [];
   const courses = apiReadPriceTab_(TRT_CONFIG.sheetName, "Treatment ID");
   const stays = apiReadQuarantine_();
   return links.map(function (x) {
      const c = courses.filter(function (t) { return t["Treatment ID"] === x["Treatment ID"]; })[0];
      if (!c || c["Status"] !== "Active") return null;
      const others = apiTreatmentStays_(x["Treatment ID"], null, stays).filter(function (s) {
         return s["Quarantine ID"] !== stay["Quarantine ID"] && s["Stay Status"] !== "Closed";
      });
      return { id: c["Treatment ID"], productId: c["Product ID"], onlyStay: others.length === 0,
               otherStays: others.map(function (s) { return s["Quarantine ID"]; }) };
   }).filter(function (c) { return !!c; });
}

// Marks the stay closed and takes the fish out of the quarantine tank's stocking.
function apiCloseQuarantine_(stay, when, user) {
   const sheet = apiQuarantineSheet_();
   const rows = apiReadPriceTab_(QT_CONFIG.sheetName, "Quarantine ID");
   const rec = rows.filter(function (s) { return s["Quarantine ID"] === stay["Quarantine ID"]; })[0];
   if (!rec) return;
   apiWriteChanges_(sheet, rec._row, rec, { "Stay Status": "Closed" });
   apiQuarantineUnassign_(stay["Tank ID"], stay["Species ID"], when, user);
}

// Ends the quarantine tank's assignment, but only when no other open stay in
// that tank holds the same species - two batches of the same fish can overlap.
function apiQuarantineUnassign_(tankId, speciesId, when, user) {
   const others = apiReadQuarantine_().filter(function (s) {
      return s["Tank ID"] === tankId && s["Species ID"] === speciesId &&
             s["Stay Status"] !== "Closed" && s["Status"] !== "Retired";
   });
   if (others.length) return false;
   try {
      const sheet = apiSheet_("tankAssignments");
      const rows = apiReadTable_("assignments").rows;
      const hit = rows.filter(function (r) {
         return r["Tank ID"] === tankId && r["Item ID"] === speciesId && r["Active"] === true && !r["Date Removed"];
      })[0];
      if (!hit) return false;
      apiWriteChanges_(sheet, hit._row, hit, { "Date Removed": when, "Active": false });
      return true;
   } catch (e) {
      console.warn("Quarantine unassign failed: " + e);
      return false;
   }
}

// A mistyped outcome is retired, which reopens the stay if it had closed it.
function apiRetireQuarantineOutcome_(req, user) {
   const sheet = apiOutcomesSheet_();
   const rows = apiReadOutcomes_();
   const rec = rows.filter(function (o) { return o["Outcome ID"] === String(req.id || "").trim(); })[0];
   if (!rec) throw apiError_("NOT_FOUND", "That outcome no longer exists.");
   const stay = apiReadQuarantine_().filter(function (s) { return s["Quarantine ID"] === rec["Quarantine ID"]; })[0];
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't change a quarantine.");
   if (stay && !apiCanLogTank_(user, stay["Tank ID"])) throw apiError_("FORBIDDEN", "You can't work in that tank.");
   if (rec["Status"] === "Retired") return { id: rec["Outcome ID"] };

   apiWriteChanges_(sheet, rec._row, rec, { "Status": "Retired" });
   if (stay && stay["Stay Status"] === "Closed") {
      const qSheet = apiQuarantineSheet_();
      const fresh = apiReadPriceTab_(QT_CONFIG.sheetName, "Quarantine ID")
         .filter(function (s) { return s["Quarantine ID"] === stay["Quarantine ID"]; })[0];
      if (fresh) apiWriteChanges_(qSheet, fresh._row, fresh, { "Stay Status": "Open" });
      apiQuarantineAssign_(stay["Tank ID"], stay["Species ID"], new Date(), "Reopened " + stay["Quarantine ID"], user);
   }
   apiLog_(user, "Edit", QO_CONFIG.sheetName, rec["Outcome ID"], "Retired; the stay is open again.");
   return { id: rec["Outcome ID"] };
}

// ------------------------------------------------------------
// Attaching a treatment to a stay
// req: { quarantineId, treatmentId, notes }
// ------------------------------------------------------------

function apiLinkQuarantineTreatment_(req, user) {
   const stayId = String(req.quarantineId || "").trim();
   const trtId = String(req.treatmentId || "").trim();
   const stays = apiReadQuarantine_();
   const stay = stays.filter(function (s) { return s["Quarantine ID"] === stayId; })[0];
   if (!stay) throw apiError_("NOT_FOUND", "That quarantine no longer exists.");
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't change a quarantine.");
   if (!apiCanLogTank_(user, stay["Tank ID"])) throw apiError_("FORBIDDEN", "You can't work in that tank.");

   const course = apiReadPriceTab_(TRT_CONFIG.sheetName, "Treatment ID")
      .filter(function (t) { return t["Treatment ID"] === trtId; })[0];
   if (!course) throw apiError_("NOT_FOUND", "That treatment no longer exists.");
   // The water a course doses is one tank's water. Attaching another tank's
   // course here would say these fish are being treated when they are not.
   if (course["Tank ID"] !== stay["Tank ID"]) {
      throw apiError_("INVALID", "That course is dosing " + apiTankLabel_(course["Tank ID"]) +
                                 ", not " + apiTankLabel_(stay["Tank ID"]) + ".");
   }

   const links = apiReadQuarantineTreatments_();
   const dupe = links.filter(function (x) {
      return x["Quarantine ID"] === stayId && x["Treatment ID"] === trtId && x["Status"] !== "Retired";
   })[0];
   if (dupe) throw apiError_("INVALID", "That course is already attached to this stay.");

   const sheet = apiQuarantineTreatmentsSheet_();
   const id = apiNextSeqId_(links, "Link ID", QX_CONFIG.prefix);
   apiAppendRow_(sheet, {
      "Link ID": id, "Quarantine ID": stayId, "Treatment ID": trtId,
      "Linked On": new Date(), "Linked By": apiWho_(user),
      "Notes": String(req.notes || "").trim(), "Status": "Active"
   });

   apiLog_(user, "Link", QX_CONFIG.sheetName, id,
           trtId + " attached to " + stayId + " (" + apiSpeciesLabel_(stay["Species ID"]) +
           " in " + apiTankLabel_(stay["Tank ID"]) + ")");
   // Everything the course already is, so the screen can say what these fish
   // are getting without a second call.
   return { id: id, treatment: course, alsoOn: apiTreatmentStays_(trtId, null, stays)
      .filter(function (s) { return s["Quarantine ID"] !== stayId; })
      .map(function (s) { return { id: s["Quarantine ID"], species: apiSpeciesLabel_(s["Species ID"]) }; }) };
}

// Detaching says "this course wasn't for these fish" - it never stops the
// course, because the tank's water is still dosed either way.
function apiUnlinkQuarantineTreatment_(req, user) {
   const sheet = apiQuarantineTreatmentsSheet_();
   const links = apiReadQuarantineTreatments_();
   const rec = links.filter(function (x) { return x["Link ID"] === String(req.id || "").trim(); })[0];
   if (!rec) throw apiError_("NOT_FOUND", "That link no longer exists.");
   const stay = apiReadQuarantine_().filter(function (s) { return s["Quarantine ID"] === rec["Quarantine ID"]; })[0];
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't change a quarantine.");
   if (stay && !apiCanLogTank_(user, stay["Tank ID"])) throw apiError_("FORBIDDEN", "You can't work in that tank.");

   apiLog_(user, "Unlink", QX_CONFIG.sheetName, rec["Link ID"],
           rec["Treatment ID"] + " detached from " + rec["Quarantine ID"] + "; the course is still running");
   apiWriteChanges_(sheet, rec._row, rec, { "Status": "Retired" });
   return { id: rec["Link ID"], treatmentId: rec["Treatment ID"] };
}

// ------------------------------------------------------------
// The observation log
// req: { quarantineId, observedOn, appetite, concern, notes }
// ------------------------------------------------------------

function apiAddObservation_(req, user) {
   const stayId = String(req.quarantineId || "").trim();
   const stay = apiReadQuarantine_().filter(function (s) { return s["Quarantine ID"] === stayId; })[0];
   if (!stay) throw apiError_("NOT_FOUND", "That quarantine no longer exists.");
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't add to a quarantine.");
   if (!apiCanLogTank_(user, stay["Tank ID"])) throw apiError_("FORBIDDEN", "You can't work in that tank.");

   const when = apiParseDate_(String(req.observedOn || "").slice(0, 10) || apiTodayText_());
   const appetites = apiQuarantineOptions_(QN_CONFIG.appetiteList, QN_CONFIG.appetites);
   const want = String(req.appetite || "").trim();
   const appetite = appetites.filter(function (a) { return a.toLowerCase() === want.toLowerCase(); })[0] || "";
   const notes = String(req.notes || "").trim();
   const concern = req.concern === true || String(req.concern) === "true";
   // A row with no appetite, no note and no flag records nothing.
   if (!appetite && !notes && !concern) throw apiError_("INVALID", "Add an appetite, a note, or flag a concern.");

   const sheet = apiObservationsSheet_();
   const rows = apiReadObservations_();
   const id = apiNextSeqId_(rows, "Observation ID", QN_CONFIG.prefix);
   apiAppendRow_(sheet, {
      "Observation ID": id, "Quarantine ID": stayId, "Observed On": when,
      "Appetite": appetite, "Concern": concern, "Notes": notes,
      "Recorded By": apiWho_(user), "Recorded At": new Date(), "Status": "Active"
   });

   apiLog_(user, "Add", QN_CONFIG.sheetName, id,
           stayId + " " + apiSpeciesLabel_(stay["Species ID"]) + " on " + apiDateText_(when) +
           ": " + [appetite, concern ? "concern flagged" : "", notes].filter(String).join(", "));
   return { id: id };
}

// A mistyped observation is retired rather than deleted, so the run of days
// stays intact and you can see that something was taken back.
function apiRetireObservation_(req, user) {
   const sheet = apiObservationsSheet_();
   const rec = apiReadObservations_().filter(function (o) { return o["Observation ID"] === String(req.id || "").trim(); })[0];
   if (!rec) throw apiError_("NOT_FOUND", "That observation no longer exists.");
   const stay = apiReadQuarantine_().filter(function (s) { return s["Quarantine ID"] === rec["Quarantine ID"]; })[0];
   if (!apiCan_(user, "workInTanks")) throw apiError_("FORBIDDEN", "You can't change a quarantine.");
   if (stay && !apiCanLogTank_(user, stay["Tank ID"])) throw apiError_("FORBIDDEN", "You can't work in that tank.");
   apiLog_(user, "Retire", QN_CONFIG.sheetName, rec["Observation ID"],
           "Observation on " + apiDateText_(rec["Observed On"]) + " taken back");
   apiWriteChanges_(sheet, rec._row, rec, { "Status": "Retired" });
   return { id: rec["Observation ID"] };
}

// "FS-36 Dwarf Neon Rainbowfish" for a log line.
function apiSpeciesLabel_(id) {
   const rec = apiFindById_("species", String(id || "").trim());
   return rec ? String(id).trim() + " " + rec["Common Name"] : String(id || "").trim();
}

function apiTodayText_() {
   return Utilities.formatDate(new Date(), apiSs_().getSpreadsheetTimeZone(), "yyyy-MM-dd");
}
