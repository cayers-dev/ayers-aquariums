// ============================================================
// AYERS AQUARIUMS - PERMANENT DELETE (admins only)
//
// Retire (Api.gs) and Remove (Photos.gs) keep everything and only hide
// it. The actions here delete for good, for an Admin who confirms in
// the app:
//   - a species, equipment, plant or medication, with everything that
//     refers to it: tank assignment history, receipt links, wishes and
//     their compatibility checks, photos and image credits
//   - a tank, with its history: assignments, target ranges, water test
//     sessions and readings, water changes, receipt links and
//     compatibility checks; it's also taken off users' tank lists
//   - a receipt, with its record links
//   - an item photo
// Drive files (receipt photos, item photos) are moved to the Drive
// trash, where Google keeps them for 30 days. Each delete is written
// to the Change Log with what went with it.
// ============================================================

// Deletes every row of a tab whose value in column `header` passes test(value).
// Rows are deleted from the bottom up so row numbers don't shift mid-way.
// Returns { count, rows } where rows are the deleted rows as { header: value }.
function apiDeleteRowsWhere_(sheet, header, test) {
   if (!sheet) return { count: 0, rows: [] };
   const last = apiLastDataRow_(sheet);
   if (last < 2) return { count: 0, rows: [] };
   const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
   const headers = values[0].map(h => String(h).trim());
   const c = headers.indexOf(header);
   if (c === -1) return { count: 0, rows: [] };
   const hits = [];
   for (let r = 1; r < values.length; r++) {
      if (test(values[r][c])) {
         const o = {};
         headers.forEach((h, i) => { if (h) o[h] = values[r][i]; });
         hits.push({ row: r + 1, data: o });
      }
   }
   for (let i = hits.length - 1; i >= 0; i--) sheet.deleteRow(hits[i].row);
   return { count: hits.length, rows: hits.map(h => h.data) };
}

// A tab by name, or null if it doesn't exist.
function apiTabOrNull_(name) {
   return apiSs_().getSheetByName(name);
}

// Moves a Drive file to the trash (Google keeps it 30 days). Returns true if it was trashed.
function apiTrashDriveFile_(fileId) {
   if (!fileId) return false;
   try { DriveApp.getFileById(fileId).setTrashed(true); return true; } catch (e) { return false; }
}

// The Drive file ID inside a drive.google.com/file/d/... link ("" if none).
function apiDriveFileId_(url) {
   const m = String(url || "").match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
   return m ? m[1] : "";
}

// True if the Drive file sits in the Item Photos folder (an uploaded item photo,
// not some other file a link happens to point at).
function apiIsItemPhotoFile_(fileId) {
   const folderId = PropertiesService.getScriptProperties().getProperty("ITEM_PHOTOS_FOLDER_ID");
   if (!fileId || !folderId) return false;
   try {
      const parents = DriveApp.getFileById(fileId).getParents();
      while (parents.hasNext()) if (parents.next().getId() === folderId) return true;
   } catch (e) { /* not found: nothing to trash */ }
   return false;
}

// "3 tank assignments, 1 receipt link" from { label: count } (zero counts left out).
function apiCountsText_(counts) {
   return Object.keys(counts).filter(k => counts[k]).map(k => counts[k] + " " + k).join(", ");
}


// ------------------------------------------------------------
// Records: species, equipment, plants, medications, tanks
// req: { table, id }
// ------------------------------------------------------------
function apiDeleteRecord_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const table = req.table;
   const def = API_TABLES[table];
   if (!def || !def.id || ["tanks", "species", "equipment", "plants", "medications", "foods"].indexOf(table) === -1) {
      throw apiError_("BAD_REQUEST", "That record can't be deleted.");
   }
   const id = String(req.id || "");
   const rec = apiFindById_(table, id);
   if (!rec) throw apiError_("NOT_FOUND", "That record no longer exists.");
   const counts = {};
   const is = v => String(v).trim() === id;

   if (table === "tanks") {
      counts["tank assignment rows"] = apiDeleteRowsWhere_(apiSheet_("tankAssignments"), "Tank ID", is).count;
      counts["target ranges"] = apiDeleteRowsWhere_(apiSheet_("waterParameters"), "Tank ID", is).count;
      // Water test sessions, then the readings that belonged to them.
      const sessions = apiDeleteRowsWhere_(apiTabOrNull_(WATER_CONFIG.sessionsSheetName), "Tank ID", is);
      const sessionIds = {};
      sessions.rows.forEach(r => sessionIds[String(r["Session ID"]).trim()] = true);
      counts["water test sessions"] = sessions.count;
      counts["water test readings"] = apiDeleteRowsWhere_(apiTabOrNull_(WATER_CONFIG.testsSheetName), "Session ID", v => !!sessionIds[String(v).trim()]).count;
      counts["water changes"] = apiDeleteRowsWhere_(apiTabOrNull_(MAINT_CONFIG.waterChangesSheetName), "Tank ID", is).count;
      counts["receipt links"] = apiDeleteRowsWhere_(apiTabOrNull_(RECEIPTS_CONFIG.linksSheetName), "Item ID", is).count;
      counts["compatibility checks"] = apiDeleteRowsWhere_(apiTabOrNull_(WISH_CONFIG.compatSheetName), "Tank ID", is).count;
      counts["treatments (and their doses)"] = apiDeleteTreatmentsWhere_("Tank ID", id, user);
      counts["maintenance notes"] = apiDeleteMaintNotesWhere_("Tank ID", id);
      counts["price tracker rows"] = apiDeletePricesForRecord_(id, user);
      counts["receipt item lines"] = apiRemoveReceiptLinesFor_("Record ID", id);
      // Take the tank off every user's Assigned Tanks list.
      const usersSheet = apiEnsureSupportTabs_().users;
      const col = apiHeaderMap_(usersSheet).map["assigned tanks"];
      let users = 0;
      if (col) {
         apiGetUsers_(true).forEach(u => {
            if (u.tanks.indexOf(id) === -1) return;
            usersSheet.getRange(u.row, col).setValue(u.tanks.filter(t => t !== id).join(", "));
            users++;
         });
      }
      counts["user tank lists updated"] = users;
      apiDeletePhotosFor_(is, rec, counts);
      apiClearUsersCache_();
   } else {
      counts["tank assignment rows"] = apiDeleteRowsWhere_(apiSheet_("tankAssignments"), "Item ID", is).count;
      counts["receipt links"] = apiDeleteRowsWhere_(apiTabOrNull_(RECEIPTS_CONFIG.linksSheetName), "Item ID", is).count;
      // Wishes for the item, and the compatibility checks for those wishes.
      const wishes = apiDeleteRowsWhere_(apiTabOrNull_(WISH_CONFIG.sheetName), "Item ID", is);
      const wishIds = {};
      wishes.rows.forEach(r => wishIds[String(r["Wish ID"]).trim()] = true);
      counts["wishes"] = wishes.count;
      counts["compatibility checks"] = apiDeleteRowsWhere_(apiTabOrNull_(WISH_CONFIG.compatSheetName), "Wish ID", v => !!wishIds[String(v).trim()]).count +
                                       apiDeleteRowsWhere_(apiTabOrNull_(WISH_CONFIG.compatSheetName), "Item ID", is).count;
      apiDeletePhotosFor_(is, rec, counts);
      counts["image credits"] = apiDeleteRowsWhere_(apiTabOrNull_("Image Credits"), "Species ID", is).count;
      // Price tracker (Prices.gs): its price item and every price gathered for it.
      counts["price tracker rows"] = apiDeletePricesForRecord_(id, user);
      if (table === "medications") counts["treatments (and their doses)"] = apiDeleteTreatmentsWhere_("Product ID", id, user);
      // Notes about this item stay as tank history, with the item unlinked.
      counts["maintenance notes (the item is unlinked)"] = apiDeleteMaintNotesWhere_("Item ID", id);
      counts["receipt item lines"] = apiRemoveReceiptLinesFor_("Record ID", id);
   }

   // The record itself (found again by ID, since rows above may be on other tabs only).
   apiDeleteRowsWhere_(apiSheet_(def.sheetKey), def.id, is);
   const title = table === "tanks" ? rec["Tank Name"] : table === "medications" ? rec["Product Name"] : apiItemTitle_(table, rec);
   const also = apiCountsText_(counts);
   apiLog_(user, "Delete", def.label, id, (title ? title + ". " : "") + (also ? "Also deleted: " + also : "Nothing else referred to it."));
   CacheService.getScriptCache().remove("item_photo_ids");
   return { deleted: id, also: counts };
}


// ------------------------------------------------------------
// Receipts
// req: { id }
// ------------------------------------------------------------
function apiDeleteReceipt_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const tabs = apiEnsureReceiptTabs_();
   const id = String(req.id || "");
   const rec = apiReadReceipts_().find(r => r["Receipt ID"] === id);
   if (!rec) throw apiError_("NOT_FOUND", "That receipt no longer exists.");
   const is = v => String(v).trim() === id;
   const counts = {};
   counts["record links"] = apiDeleteRowsWhere_(tabs.links, "Receipt ID", is).count;
   // Item lines: their prices are undone (ReceiptLines.gs), then the lines go.
   counts["item lines (and the prices they added)"] = apiRemoveReceiptLines_(rec, user);
   counts["photo moved to Drive trash"] = apiTrashDriveFile_(String(rec["Drive File ID"] || "") || apiDriveFileId_(rec["Photo Link"])) ? 1 : 0;
   // Wishes that pointed at this receipt keep everything else; only the receipt reference is cleared.
   const wishSheet = apiTabOrNull_(WISH_CONFIG.sheetName);
   let wishes = 0;
   if (wishSheet) {
      const col = apiHeaderMap_(wishSheet).map["receipt id"];
      const last = apiLastDataRow_(wishSheet);
      if (col && last >= 2) {
         const vals = wishSheet.getRange(2, col, last - 1, 1).getValues();
         vals.forEach((v, i) => { if (is(v[0])) { wishSheet.getRange(i + 2, col).setValue(""); wishes++; } });
      }
   }
   counts["wish receipt references cleared"] = wishes;
   apiDeleteRowsWhere_(tabs.receipts, "Receipt ID", is);
   const also = apiCountsText_(counts);
   apiLog_(user, "Delete", "Receipts", id, (rec["File Name"] ? rec["File Name"] + ". " : "") + (also ? "Also: " + also : ""));
   return { deleted: id, also: counts };
}


// ------------------------------------------------------------
// Photos of a record: rows deleted, files to the Drive trash (the list picture
// too, if it was an uploaded photo rather than a link to someone else's).
function apiDeletePhotosFor_(is, rec, counts) {
   const photos = apiDeleteRowsWhere_(apiTabOrNull_(PHOTO_CONFIG.sheetName), "Item ID", is);
   const trashed = {};
   photos.rows.forEach(r => { const f = apiDriveFileId_(r["Photo URL"]); if (f && !trashed[f] && apiTrashDriveFile_(f)) trashed[f] = true; });
   const thumb = apiDriveFileId_(rec["Thumbnail URL"]);
   if (thumb && !trashed[thumb] && apiIsItemPhotoFile_(thumb) && apiTrashDriveFile_(thumb)) trashed[thumb] = true;
   counts["photos"] = photos.count;
   counts["photo files moved to Drive trash"] = Object.keys(trashed).length;
}


// Item photos
// req: { photoId }
// ------------------------------------------------------------
function apiDeletePhoto_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const p = apiFindPhoto_(String(req.photoId || ""));
   const trashed = apiTrashDriveFile_(apiDriveFileId_(p["Photo URL"]));
   apiDeleteRowsWhere_(apiPhotosSheet_(), "Photo ID", v => String(v).trim() === p["Photo ID"]);
   let item = null;
   try { item = apiPhotoItem_(p["Item ID"]); } catch (e) { item = null; }
   if (item && String(item.rec["Thumbnail URL"] || "") === String(p["Photo URL"])) apiSetThumbnail_(user, item.type, item.rec, "");
   apiLog_(user, "Delete", PHOTO_CONFIG.sheetName, p["Photo ID"], p["Item ID"] + (p["Caption"] ? " · " + p["Caption"] : "") +
           (trashed ? ". File moved to Drive trash." : ". The Drive file couldn't be found to trash."));
   CacheService.getScriptCache().remove("item_photo_ids");
   return { deleted: p["Photo ID"] };
}


// ============================================================
// THE RECORDS THAT USED TO ONLY RETIRE
//
// Retiring hides a record and keeps it. Deleting takes the row off the sheet,
// and Sheets' own version history is the only way back - so each of these
// writes to the Change Log BEFORE removing anything, keeping the ID, the
// title and the counts. The log is the one place a delete can't erase.
//
// Two of them refuse rather than cascade. A test type is named by hundreds of
// readings and a user is stamped on everything they ever logged: deleting
// either would quietly damage records that aren't the one being deleted.
// ============================================================

// One water test session and every reading taken in it.
// req: { id }
function apiDeleteWaterSession_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const tabs = apiEnsureWaterTabs_();
   const id = String(req.id || "").trim();
   const rec = apiReadSheetRows_(tabs.sessions, "Session ID").find(r => r["Session ID"] === id);
   if (!rec) throw apiError_("NOT_FOUND", "That test session no longer exists.");

   const counts = {};
   counts["readings"] = apiDeleteRowsWhere_(tabs.tests, "Session ID", v => String(v).trim() === id).count;
   apiLog_(user, "Delete", "Water Test Sessions", id,
           apiTankLabel_(rec["Tank ID"]) + " " + apiDateText_(rec["Tested At"]) + ". " +
           (apiCountsText_(counts) ? "Also deleted: " + apiCountsText_(counts) : "It had no readings."));
   apiDeleteRowsWhere_(tabs.sessions, "Session ID", v => String(v).trim() === id);
   return { deleted: id, also: counts };
}

// One reading on its own. The session it belonged to stays.
// req: { id }
function apiDeleteWaterReading_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const tabs = apiEnsureWaterTabs_();
   const id = String(req.id || "").trim();
   const rec = apiReadSheetRows_(tabs.tests, "Test ID").find(r => r["Test ID"] === id);
   if (!rec) throw apiError_("NOT_FOUND", "That reading no longer exists.");
   apiLog_(user, "Delete", "Water Tests", id,
           [rec["Test Type ID"], rec["Value"], rec["Units"]].filter(String).join(" ") + " from " + rec["Session ID"]);
   apiDeleteRowsWhere_(tabs.tests, "Test ID", v => String(v).trim() === id);
   return { deleted: id };
}

// One water change.
// req: { id }
function apiDeleteWaterChange_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const tabs = apiEnsureMaintTabs_();
   const id = String(req.id || "").trim();
   const rec = apiReadSheetRows_(tabs.waterChanges, "Water Change ID").find(r => r["Water Change ID"] === id);
   if (!rec) throw apiError_("NOT_FOUND", "That water change no longer exists.");
   apiLog_(user, "Delete", "Water Changes", id,
           apiTankLabel_(rec["Tank ID"]) + " " + apiDateText_(rec["Performed At"]) +
           (rec["Percentage"] !== "" ? ", " + rec["Percentage"] + "%" : "") +
           (rec["Gallons"] !== "" ? " / " + rec["Gallons"] + " gal" : ""));
   apiDeleteRowsWhere_(tabs.waterChanges, "Water Change ID", v => String(v).trim() === id);
   return { deleted: id };
}

// One maintenance note.
// req: { id }
function apiDeleteMaintNote_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const sheet = apiEnsureNotesTab_();
   const id = String(req.id || "").trim();
   const rec = apiReadSheetRows_(sheet, "Note ID").find(r => r["Note ID"] === id);
   if (!rec) throw apiError_("NOT_FOUND", "That note no longer exists.");
   apiLog_(user, "Delete", "Maintenance Notes", id,
           apiTankLabel_(rec["Tank ID"]) + ": " + String(rec["Summary"] || "").slice(0, 120));
   apiDeleteRowsWhere_(sheet, "Note ID", v => String(v).trim() === id);
   return { deleted: id };
}

// One recorded tank volume. Deleting the one in effect changes what every water
// change and dose on or after its date is worked out against, so the log says which.
// req: { id }
function apiDeleteTankVolume_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const sheet = apiVolumesSheet_();
   const id = String(req.id || "").trim();
   const rec = apiReadPriceTab_(TV_CONFIG.sheetName, "Volume ID").find(r => r["Volume ID"] === id);
   if (!rec) throw apiError_("NOT_FOUND", "That volume entry no longer exists.");
   apiLog_(user, "Delete", TV_CONFIG.sheetName, id,
           apiTankLabel_(rec["Tank ID"]) + " " + rec["Actual Volume (gal)"] + " gal from " +
           String(rec["Effective From"]).slice(0, 10) +
           ". Anything on or after that date now reads the entry before it.");
   apiDeleteRowsWhere_(sheet, "Volume ID", v => String(v).trim() === id);
   return { deleted: id };
}

// A test type, but only while nothing uses it. Readings name their type by ID,
// so removing one that is in use would leave them pointing at nothing - and the
// reading is the measurement, which is worth more than the tidy-up.
// req: { id }
function apiDeleteTestType_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   const tabs = apiEnsureWaterTabs_();
   const id = String(req.id || "").trim();
   const rec = apiReadTestTypes_().find(t => t["Test Type ID"] === id);
   if (!rec) throw apiError_("NOT_FOUND", "That test type no longer exists.");

   const used = apiReadSheetRows_(tabs.tests, "Test ID")
      .filter(r => String(r["Test Type ID"]).trim() === id).length;
   if (used) {
      throw apiError_("IN_USE", id + " " + rec["Name"] + " is on " + used + " reading" + (used === 1 ? "" : "s") +
         ", so it can't be deleted. Retire it instead - it stops being offered on new tests and the old readings keep their name.");
   }
   // Target ranges name the type too, and those go with it.
   const counts = {};
   counts["target ranges"] = apiDeleteRowsWhere_(apiSheet_("waterParameters"), "Test Type ID", v => String(v).trim() === id).count;
   apiLog_(user, "Delete", "Test Types", id, rec["Name"] +
           ". " + (apiCountsText_(counts) ? "Also deleted: " + apiCountsText_(counts) : "Nothing referred to it."));
   apiDeleteRowsWhere_(tabs.types, "Test Type ID", v => String(v).trim() === id);
   return { deleted: id, also: counts };
}

// A user, but only while nothing of theirs is on record. Their ID is stamped on
// every test, dose, water change and note they logged; deleting the person would
// leave that work crediting an ID that no longer resolves to a name.
// req: { id }
function apiDeleteUser_(req, user) {
   apiRequireCan_(user, "deleteRecords");
   apiRequireAdmin_(user);
   const id = String(req.id || "").trim();
   const all = apiGetUsers_(true);
   const rec = all.find(u => u.id === id);
   if (!rec) throw apiError_("NOT_FOUND", "That user no longer exists.");
   if (rec.id === user.id) throw apiError_("INVALID", "You can't delete your own account.");

   const work = apiUserWorkCounts_(id);
   const total = Object.keys(work).reduce((n, k) => n + work[k], 0);
   if (total) {
      throw apiError_("IN_USE", rec.name + " has " + apiCountsText_(work) +
         " on record, so the account can't be deleted. Set them to inactive instead - they lose access and their work keeps their name.");
   }
   const usersSheet = apiEnsureSupportTabs_().users;
   apiLog_(user, "Delete", "App Users", id, rec.name + " (" + rec.email + "), " + rec.role + ". Nothing of theirs was on record.");
   apiDeleteRowsWhere_(usersSheet, "User ID", v => String(v).trim() === id);
   apiClearUsersCache_();
   return { deleted: id };
}

// Everything a user is stamped on. Only non-zero counts come back.
function apiUserWorkCounts_(id) {
   const is = v => String(v).trim() === id;
   const tally = (sheet, header) => {
      if (!sheet) return 0;
      try { return apiReadSheetRows_(sheet, apiHeaderValues_(sheet)[0]).filter(r => is(r[header])).length; }
      catch (e) { return 0; }
   };
   const water = apiEnsureWaterTabs_();
   const maint = apiEnsureMaintTabs_();
   const out = {
      "water test sessions": tally(water.sessions, "Tested By"),
      "water test readings": tally(water.tests, "Tested By"),
      "water changes": tally(maint.waterChanges, "Performed By"),
      "maintenance notes": tally(apiTabOrNull_(MNOTE_CONFIG.sheetName), "Logged By"),
      "tank volumes": tally(apiTabOrNull_(TV_CONFIG.sheetName), "Recorded By"),
      "treatments": tally(apiTabOrNull_(TRT_CONFIG.sheetName), "Started By")
   };
   Object.keys(out).forEach(k => { if (!out[k]) delete out[k]; });
   return out;
}

// "TK-8 Chris Work" for a log line. apiTankName_ (Api.gs) gives the name alone,
// and a log entry needs the ID beside it to stay readable once the tank is gone.
function apiTankLabel_(tankId) {
   const id = String(tankId || "").trim();
   const name = apiTankName_(id);
   return name ? id + " " + name : id;
}
