## Chrome Web Store submission: Copy Kit for Cornerstone

Everything the Chrome Web Store Developer Dashboard asks for, in the order of its tabs. Copy each field into the dashboard as it is. Text inside code blocks is ready to paste; the store shows descriptions as plain text, so they use no Markdown.

The extension does nine things with one purpose, helping Cornerstone administrators copy and document what they manage:

- **Reports:** export, import and document Reporting 2.0 report settings.
- **Custom emails:** export and import the custom emails of ILT sessions, curricula, materials, online training and admin emails.
- **Learning assignments:** export the full configuration of Learning Assignment Tool assignments, one or many, with the criteria of the groups they use, as a readable document, JSON or an Excel summary.
- **Groups:** export one or many groups, import groups from a file as unpublished drafts, compare two exports, and show which assignments use a group.
- **Security roles:** export one or many security roles (general details, permissions, constraints, dynamic assignment and optional users) to HTML, JSON or Excel, and import roles from JSON to create new roles or update existing ones.
- **Playlists:** export one or many learner playlists, with their items, comments and cover images, and import them as new playlists.
- **Curricula:** export curricula as an admin document, a short outline, a titles-only list, a learner guide, an Excel summary or JSON.
- **Video links:** show the direct MP4 link of an uploaded video on the Video Admin page.

A settings page (the toolbar icon, or Extension options) switches each tool on or off.

### Before you submit

- **Approval.** The listing is published under a developer account and names a publisher. Check with your manager (and, if needed, Legal or IT) that you may publish it, and under whose name.
- **Developer account.** Register at [https://chrome.google.com/webstore/devconsole](https://chrome.google.com/webstore/devconsole). It costs a one-time US$5 fee and needs 2-step verification on the Google account. Pay the fee yourself in the dashboard.
- **Trader status.** The dashboard asks whether you publish as a trader (a business) under EU law. A free tool shared by an employee is usually "non-trader", but follow your company's guidance.
- **Privacy policy URL.** Hosted on GitHub: [https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md](https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md) (the contact line points to the Issues page). The policy was updated for group import (effective 12 December 2026). Push it before you submit.
- **Support contact.** The GitHub Issues page: [https://github.com/willswordsatwork/cornerstone-userscripts/issues](https://github.com/willswordsatwork/cornerstone-userscripts/issues)
- **Summary.** The summary below now mentions playlists and curricula. manifest.json (version 3.1.0) already has it; the store takes the summary from there.
- **Promo tiles.** The small and marquee tiles in [images/](images/) show the name "Copy Kit for Cornerstone".
- **Screenshots.** Five, covering reports and emails, plus one that shows where the buttons appear. The store takes at most five, so learning assignments, groups, playlists and curricula have no screenshot of their own; the description covers them. Add security roles to the list of features covered by the description rather than dedicated screenshots.

### Package

Upload the zip that package-extension.ps1 builds, dist/csod-report-settings-extension-\<version\>.zip (the version is in manifest.json). Build it again whenever a script changes, and raise "version" in manifest.json first. The store rejects an upload whose version is not higher than the last one.

### Store listing tab

#### Title

Taken from manifest.json (24 of 75 characters):

```
Copy Kit for Cornerstone
```

#### Summary

Taken from manifest.json ("description"), which already matches (111 of 132 characters):

```
Export, import and document Cornerstone reports, emails, learning assignments, groups, security roles, playlists and curricula.

```

#### Description

```
Copy Kit moves Cornerstone settings through files: Reporting 2.0 reports, the custom emails of sessions, curricula, courses and Email Administration, the configuration of learning assignments, groups, and learner playlists. It also documents curricula. Use it to back up settings, copy them to another item or portal, explain how a report is built, document your learning assignments, groups and curricula, or see what changed between two exports.

REPORTS (Reporting 2.0 designer and viewer)

Export settings
Saves a report's complete saved definition as a JSON file: columns and their titles, filters and exception filters (with AND/OR groups, operators and default values), sorting, summary, chart, report options, sharing, delivery schedule, and your viewer and snapshot preferences. The file also holds the name and formula of every calculated field the report uses.

Import settings
Reads an export file and creates a new report in My Reports, or replaces the settings of the report open in the designer.
- Calculated fields are matched by name in the receiving portal. A field that exists under another ID is switched to that ID.
- Missing calculated fields can be created from the formulas in the file, in the right order, before the report is saved.
- A warning appears when a formula contains the source portal's web address.
- Choose items before importing: tick exactly which columns, filters, sorts, summary rows, chart and options to bring across. Nothing is saved until you click Import.
- Sharing, the delivery schedule and viewer preferences are optional.

Export recipe
Writes instructions another administrator can follow to build the report by hand, with no extension needed. Use it to post how a report is set up in a community forum, or to document your reports.
- Step-by-step instructions, or a settings-only summary for experienced administrators.
- Calculated field formulas are shown with field names, the way the formula editor accepts them.
- Filter values are shown by name (for example "Active" rather than "1").
- People's names are left out by default.
- Copy with formatting into a forum post, email or Word document, or download as HTML, Markdown or plain text.

CUSTOM EMAILS (ILT sessions, curricula, materials, online courses and other training, Email Administration)

Export emails
On an item's email list, saves every custom email to one JSON file: trigger, title, active state, From and Reply-To, type, reminder timing, language, condition, recipients, Cc, availability, subject, format and the full message.

Import emails
Reads that file on another session, curriculum or course and adds the emails you choose, the way you would by hand: Add Email on the matching trigger, then recipients, Cc, availability and the rest of the form, then Save.
- Emails that are already there, or whose trigger the item does not have, are skipped, so running it twice does not make duplicates.
- Optionally turn off the item's active emails that are not in the file, such as the default emails Cornerstone copies in.
- At the end you see what was added, skipped or failed, and anything to finish by hand.

One email at a time
On an open email, including an admin email in Email Administration, "Export this email" saves it (unsaved edits included) and "Import into this email" fills in the form from a file. Nothing is saved until you click Save.

LEARNING ASSIGNMENTS (Learning Assignment Tool)

Export assignment details
On an Assignment Summary, exports that assignment. On Manage Learning Assignments, tick the assignments you want (ticks are kept as you search and page) and export them all at once. For each one it records the title, ID, status, type, dates, counts, removal and re-assignment settings, every training item (type, provider, version, hours, price), options and email settings, the schedule and recurrence, the user criteria, and the modification history. For each group in the user criteria, it also records the group's details, its dynamic criteria with every value, and the people added to or excluded from it by hand.
- Save a readable HTML document that prints one assignment per page, a JSON file, an Excel summary, or any of them. The Excel summary has one row per assignment, with sheets for training, user criteria, groups, group criteria and group members, ready for Excel, Power BI or a database.
- It only reads: it opens each assignment in the background and expands its sections, the way you would. It never copies, edits or saves an assignment.
- Learners are not exported, only the counts.

GROUPS (Manage Groups and View Group)

Export Group
On a group's page, or from the Row Actions menu of any row on Manage Groups, exports that group: its details, its dynamic criteria section by section with every value, and the people added or excluded by hand. Members who belong through the criteria are not listed, only the count. Save it as HTML, JSON, an Excel summary, or any of them.

Export Groups
On Manage Groups, search and tick any number of groups (active groups only, unless you untick the filter) and export them to one file.

Import Group(s)
Reads a group export and creates a new group with the same dynamic criteria, settings, parent, owner and people added or excluded by hand. Import one group, or every group in the file at once.
- You give each new group its title and a unique Group ID.
- Before anything is saved, every field, operator and value is checked by name in your portal, each person is checked by user name, and you see the new group's member count. A group that does not pass is not saved, and the reasons are listed.
- Groups are saved as drafts. Nothing is published: you check each draft and publish it in Cornerstone yourself.

Compare Exports
Choose two export files (two group exports, or two assignment exports) and get a report of what differs: settings, criteria and their values, people added or excluded by hand, training, options and schedule. Sections are matched by their contents, so a reordered section is not reported as a change. Save the report as HTML.

Group Usage and Find Assignments Where Used
From assignment export files you choose, lists which assignments use each group. On a group's page, "Find Assignments Where Used" lists the assignments that use that group. Save the list as HTML or Excel. It is as current as the files you choose.

SECURITY ROLES (Security Role Administration and role pages)
Export Role and Export Roles
On Security Role Administration, tick any number of roles (active roles only, unless you untick the filter) and export them at once, or click Export Role on a single row or on a role's own General, Users or Assignment Rules page. For each role it records general details (name, ID, category, parent role, description, active state), direct and child-inherited permissions, general and per-permission constraints, dynamic assignment rules and, if you choose, the users assigned to the role. Save as a readable HTML document, JSON, an Excel workbook, or any combination, after a preview. Export only reads: it opens each role's wizard in the background and cancels it without saving.

Import Role(s)
Reads a security role JSON export and creates new roles or updates existing ones.
- Choose Create new role or Update an existing role, and edit each role's Name and ID before running.
- Sets general details, adds missing direct permissions (skipping child-inherited permissions), and optionally applies user-relative constraints, Group constraints (via Cornerstone's Groups API) and other OU constraints (Division, Location, Position, Grade, Cost Center and custom OUs), preserving Include Subordinates.
- Optionally imports dynamic assignment rules (unticked by default because saving rules assigns matching users immediately).
- Defaults new roles to inactive, supports an Additive only option when updating, and offers a Dry run mode. Any non-OU specific constraints or cross-portal parent roles are listed in the log for manual setup.

PLAYLISTS (My Playlists and playlist pages)

Export playlist and Export playlists
On a playlist, exports that playlist. On My Playlists, search your playlists (or the ones you follow), tick any number and export them to one file. Each playlist's title, description, privacy setting and every item in order are saved, with your comment on each item and its custom cover image.
- Save a readable HTML document, a JSON file, an Excel summary (one sheet of playlists and one of items), or any of them, after a preview.
- Cornerstone does not give out a link item's web address, so the file leaves it blank for you to type in if you import the link on another portal.

Import playlist(s)
Reads an export file and creates new playlists from it, one or all of them at once, or adds one playlist's items to the playlist open now.
- Trainings are checked against the catalog first: by their own ID on the same portal, or by ID and then title on another portal. You see what was found and can untick items or choose between trainings with the same title.
- Choose what to copy: description, privacy, item comments and cover images.
- Nothing is created until you click Import or Create, and any playlist that fails can be tried again.

CURRICULA (curriculum editor and Curricula list)

Export curriculum and Export curricula
In the curriculum editor, exports that curriculum. On the Curricula list, exports any number of the curricula listed, or ones you find by title or ID. For each one it records the title, description, keywords, provider, subjects, duration, version and recurrence options, and the whole structure: sections, subsections, notes and trainings in order, with each section's required count and each item's order, due date, instructions and other rules.
Save it in any of six ways, after a preview:
- Admin document: every rule, ID and version.
- Outline: just the sections, their rules and each item's title and type.
- Titles only: one title per row, indented, for copying.
- Learner guide: catalog style, for learners, with a "What you need to do" box that says exactly what to finish and which items are required, optional or a choice.
- Excel summary: one row per curriculum and one per section, note and training.
- JSON: every value.
It only reads. It never changes a curriculum.

TEST EXPORT (Test Engine)
On the Test Engine list or Questions and Answers print page, export one or multiple tests, including questions, answer choices and correct-answer indicators. Select tests across list pages and preview before saving. Choose JSON, Excel summary, HTML, CSV, Storyline 360 Excel or text import, or a CSOD Edge Import workbook. Edge Import workbooks require you to enter provider and other settings that the print report does not provide. This feature reads tests only; it does not create, edit or submit tests.
VIDEO LINKS (Video Admin)

On the Video Admin page, a "Direct video link" box under the player shows the video's MP4 and HLS links, with Open and Copy, the names it was uploaded and stored under, and when the links expire. On the Confirm page it also provides links to caption files.

SETTINGS

Click the Copy Kit icon in the toolbar (or open Extension options) to switch each tool on or off. A tool that is off is not loaded at all.

PRIVACY

The extension runs only on Cornerstone portals (csod.com), including Test Engine list and Questions and Answers print pages, and only on Reporting 2.0 pages, on LMS and Email Administration pages that show the email editor, on Learning Assignment Tool pages, on group pages (Manage Groups and View Group), on learner playlist pages, on the curriculum editor and Curricula list, and on the Video Admin page. It works with your existing Cornerstone session, through the same Reporting 2.0 API, Groups API, playlist and learning requests and page requests Cornerstone's own pages use, so it can only see and change what you can already see and change. Files are saved to your own computer, and files you open to import or compare are read in your browser. Nothing is sent to the developer or to anyone else, and there is no analytics or tracking.

REQUIREMENTS
- A Cornerstone portal. Reports need Reporting 2.0 and permission to create reports; emails need permission to edit the item's emails; assignments need access to the Learning Assignment Tool; groups need access to group administration, and importing needs permission to create groups; playlists need the playlist feature; curricula need permission to edit curricula.
- Chrome 111 or later.

LIMITS
- Report export reads the last saved version of a report. Save your changes first.
- Between portals, custom fields and the people, organizational units and trainings named in report filters and shares may not exist. The import warns about this; only calculated fields are matched and created.
- Conditional column colors are not copied.
- Named people in an email's recipients or Cc are listed for you to add by hand, because Cornerstone shows their names but not their IDs. Roles such as Student or Session instructors are copied.
- Email availability (organizational units) is copied only within the same portal.
- Group import needs every field, value and person in the file to exist in your portal. A parent or owner that cannot be matched is left for you to set in the draft.
- Compare Exports and Group Usage work from saved files, not live data.
- Playlist link items need their web address typed in to import on another portal, because Cornerstone does not provide it.
- Curriculum availability, emails, pricing, training units, owners and custom fields are not exported. Exporting from the Curricula list opens each curriculum in the editor (without saving), as clicking Edit does.

Copy Kit is an independent tool. It is not affiliated with, endorsed by or supported by Cornerstone OnDemand, Inc. Cornerstone is a trademark of its owner.
```

#### Category

**Productivity → Workflow & Planning**. If that is not offered, use **Productivity → Tools**.

#### Language

English (United States).

#### Graphic assets

All are in [images/](images/):

| Dashboard field | File | Size |
|---|---|---|
| Store icon | store-icon-128.png | 128 × 128, artwork in the middle 96 × 96 |
| Screenshot 1 | screenshot-1-recipe.png | 1280 × 800 |
| Screenshot 2 | screenshot-2-import.png | 1280 × 800 |
| Screenshot 3 | screenshot-3-choose-items.png | 1280 × 800 |
| Screenshot 4 | screenshot-4-emails.png | 1280 × 800 |
| Screenshot 5 | screenshot-5-where.png | 1280 × 800 |
| Small promo tile | promo-small-440x280.png | 440 × 280 |
| Marquee promo tile (optional) | promo-marquee-1400x560.png | 1400 × 560 |

The screenshots show the extension's real dialogs and buttons on fictional data over placeholder pages: a report called "Compliance Training Status" and a session called "Forklift Safety Refresher", both from "yourportal.csod.com". They hold no real people, reports or company data.

- Screenshots 1 to 3 show the report features, and screenshot 4 the email import.
- Screenshot 5, "Where to find the buttons", shows the three places the buttons appear (bottom left in Reporting 2.0, above the email options on an email list, above the form on an open email), each outlined in yellow. The store shows screenshots in upload order. Upload it first if you would rather new users see it before anything else.
- The store takes at most five screenshots, so this set is complete. Leave the global promo video field empty.

#### Additional fields

- **Official URL:** leave as "None" unless you verify a website in Google Search Console.
- **Homepage URL:** [https://github.com/willswordsatwork/cornerstone-userscripts](https://github.com/willswordsatwork/cornerstone-userscripts)
- **Support URL:** [https://github.com/willswordsatwork/cornerstone-userscripts/issues](https://github.com/willswordsatwork/cornerstone-userscripts/issues)
- **Mature content:** No.

### Privacy practices tab

#### Single purpose

```
Copy and document Cornerstone settings through files: export the settings of Reporting 2.0 reports, custom emails, learning assignments, groups and learner playlists, and the structure of curricula, to files; import reports, emails, groups (as unpublished drafts) and playlists from those files; write readable instructions for rebuilding a report; compare two exports; show which assignments use a group; and show the direct file link of an uploaded video.
```

#### Permission justification

**storage:**

```
Keeps the user's choice of which tools are switched on (chrome.storage.sync). Nothing else is stored there.
```

**scripting:**

```
Registers the content scripts the user has switched on, and unregisters the ones switched off, so a tool that is off is not loaded at all. Only the scripts in the package are registered, and only on the host permissions below.
```

**Host permissions (https://\*.csod.com/Analytics/ReportBuilder/\*, https://\*.csod.com/LMS/\*, https://\*.csod.com/Email/\*, https://\*.csod.com/phnx/driver.aspx\*, https://\*.csod.com/ui/lms-learner-playlist/\*, https://\*.csod.com/ui/acl-admin-ui/\*):**

```
Cornerstone gives each customer a portal on its own subdomain of csod.com, so every match uses a wildcard subdomain, limited to six paths. Analytics/ReportBuilder is Reporting 2.0, where the report buttons appear. LMS and Email are where Cornerstone edits custom emails: the same email editor appears on many pages under those paths (ILT sessions, curricula, materials, the training editor, Email Administration), so the email script is matched to those paths and does nothing on a page unless the email editor is on it. phnx/driver.aspx is the page that shows the Learning Assignment Tool; the assignment script does nothing there unless the page is Manage Learning Assignments or an Assignment Summary. ui/acl-admin-ui is Cornerstone's group pages: the same script adds its group buttons on Manage Groups (and an Export Group item in each row's Row Actions menu) and on View Group, and does nothing on other group pages. ui/lms-learner-playlist is the learner playlist pages (My Playlists and each playlist), where the playlist script adds its export and import buttons. The curriculum export script runs only on LMS/Admin/Curricula/NewUI (the curriculum editor) and LMS/Curricula/NewUI (the Curricula list), within the LMS path. The video link script runs only on LMS/Video/Admin/VideoAdminAdd.aspx, within the LMS path. The scripts run in the page so they can use the signed-in user's own session: the report script calls Cornerstone's Reporting 2.0 API, the email script sends the same form requests as the page's own buttons, and the assignment script opens Assignment Summary pages in a hidden frame and reads them. For groups it calls Cornerstone's Groups API (core-group-ui-bff on the portal's API host, for example us.api.csod.com) with the session token the group pages hold, using the same requests those pages make, to read groups and their criteria and, when the user imports a group and clicks Save as draft, to save it as an unpublished draft. If a group cannot be read through the API, it reads the group's page in a hidden frame instead. The playlist script calls the same playlist services the playlist pages call, with the session token the page holds, to read playlists and, when the user imports, to create playlists and add their items, comments and cover image. The curriculum export script calls the Structure page's own read methods (GetStructure, GetRecurrenceOptions) and the learner details services, and opens a curriculum in the editor by posting the Curricula list's Edit button, without saving anything.
```

#### Remote code

Select **No, I am not using remote code**. Justification, if asked:

```
All JavaScript is included in the package. The extension requests data from the user's own Cornerstone portal (report definitions, lookup lists, email forms, Learning Assignment Tool pages, group pages, Groups API responses, playlists, curriculum structures and catalog search results) but never downloads or runs code.
```

#### Data usage

The dashboard asks which kinds of user data the extension collects. The extension sends nothing to the developer, but it does handle these kinds of data on the user's behalf. Declaring them is the safer choice under the store's User Data policy:

- **Personally identifiable information.** Email exports include the names of people in an email's recipients or Cc, as Cornerstone shows them. Assignment and group exports include the names of the people who created and changed an assignment, group owners and creators, any users named in its user criteria or its groups' criteria (with the username and manager Cornerstone shows), and the people manually added to or excluded from a group (name, user ID, user name, manager, status). They are saved only to the user's own file. When the user imports a group, the user IDs of its owner and of the people added or excluded by hand are sent to the same Cornerstone portal to create the draft, after each person is looked up there by user name or name. Learners assigned the training and members who belong to a group through its criteria are not exported. Playlist exports hold the user's own comments on each item; they leave out followers' names and the user's transcript status. Curriculum exports hold no people's names.
- **Authentication information.** It uses the Cornerstone session the page already holds (the Reporting 2.0 token, the Groups API token the group pages hold, the token the playlist pages hold, and the portal's sign-in cookie for email and curriculum pages), only for requests to that same Cornerstone portal and its Cornerstone API host. The curriculum editor holds no token, so the curriculum export reads one from a learner page of the same portal and keeps it only in the open page.
- **Website content.** It reads report definitions, lookup lists, email settings, learning assignment settings, group settings and criteria, playlists (with their cover images) and curriculum structures from Cornerstone, and saves them to files on the user's computer. On the Video Admin page it shows the video file links already in the page.
- Every other category (health, financial, personal communications, location, web history, user activity): not collected.

Tick all three certifications:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** [https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md](https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md)

### Distribution tab

- **Payments:** Free of charge.
- **Visibility:** **Unlisted** is a good first choice. Only people with the link can find and install it, and you can make it Public later. Use **Public** if you want other Cornerstone customers to find it in search. **Private** (trusted testers or a Google Workspace domain) only works if your organization manages Chrome through Google Workspace.
- **Regions:** All regions.

### Test instructions (optional field for reviewers)

```
The extension only works on a Cornerstone OnDemand portal, which needs a customer login, so we cannot provide test credentials. To check the code: the package holds nine plain, unminified scripts, the manifest, background.js (which registers the scripts the user has switched on) and a settings page (settings.html, settings.js, settings.css) that stores the on/off choices with chrome.storage.sync.
- csod-report-settings-export.user.js and csod-report-settings-import.user.js run only on https://*.csod.com/Analytics/ReportBuilder/*, add three buttons (Export settings, Export recipe, Import settings) and call Cornerstone's own Reporting 2.0 API with the page's existing session.
- csod-custom-emails.user.js runs on https://*.csod.com/LMS/* and https://*.csod.com/Email/*, returns at once unless the page contains Cornerstone's email editor, and then adds Export and Import buttons. It reads and fills the page's email form by sending the same form posts as the page's own buttons to the same address.
- csod-learning-assignments.user.js runs on https://*.csod.com/phnx/driver.aspx* and https://*.csod.com/ui/acl-admin-ui/*, and returns at once unless the page is Manage Learning Assignments, an Assignment Summary, Manage Groups or View Group. On assignment pages it opens Assignment Summary pages from the same portal in a hidden frame, clicks their expand links, reads the text and saves a file. For groups it calls Cornerstone's own Groups API (core-group-ui-bff on the portal's api.csod.com host) with the token the group pages hold. Reads: GET groups (search and list), groups/{id}, groups/{id}/criteria, groups/{id}/includedmembers/paged, groups/{id}/excludedusers/paged, attributes, operators, ouDetails, drafts (search), groupadminsettings, and POST userDetails and users/search (name lookups). If a group cannot be read that way, it reads the View Group page in a hidden frame. Writes happen only in Import Group(s), only after the user has reviewed the checks and clicked Save as draft: POST previews (and GET previews/{id}/status) to count the new group's members, then POST drafts to save it as an unpublished draft. It never publishes, edits or deletes a group, and never edits an assignment. Compare Exports and Group Usage read only files the user chooses and send no requests.
- csod-playlists.user.js runs only on https://*.csod.com/ui/lms-learner-playlist/* and adds Export playlist, Export playlists and Import playlist(s) buttons. It calls the same services the playlist pages call, with the page's own session token (POST /services/x/session/v1/session/refresh when it runs out). Reads: GET /services/api/lms/user/{userId}/Playlists and Followed/Playlists (lists), Playlist/{id}/MetaData and Playlist/{id}/TrainingItems, the playlist's cover image, TrainingInfoForPredictiveSearch (catalog search) and externalcontent-service urlscraper/metadata (a link's thumbnail). Writes happen only when the user imports and clicks Import or Create: POST /services/api/lms/Playlist/Create, PATCH /services/x/playlist-service/v1/playlists/{id} (description, privacy), POST Playlist/{id}/TrainingItems and Playlist/{id}/ExternalContent (items), PATCH playlists/{id}/items/{itemId} (comments) and PATCH playlists/{id}/thumbnail (cover image). It never deletes a playlist or an item.
- csod-curricula-export.user.js runs only on https://*.csod.com/LMS/Admin/Curricula/NewUI/* and https://*.csod.com/LMS/Curricula/NewUI/* and adds Export curriculum and Export curricula buttons. It reads only: POST Structure.aspx/GetStructure and GetRecurrenceOptions (the curriculum editor's own read methods), GET /services/api/lms/training/{id}/details, trainingdetails and TrainingInfoForPredictiveSearch. Those services need a session token that the editor pages do not hold, so it reads one from a learner page of the same portal (GET /ui/lms-learner-playlist/UsersPlaylists). To open a curriculum in the editor it loads the Curricula list, posts its search and posts the row's Edit button, as a user would; it never posts a Save, Next or Delete button, so nothing is changed.
- csod-mp4-video-link.user.js runs only on https://*.csod.com/LMS/Video/Admin/VideoAdminAdd.aspx* and shows the video's MP4 and HLS links, read from the player settings in the page, with Open and Copy links. It sends no requests.
No data leaves the user's browser except requests to that Cornerstone portal and its Cornerstone API host. The screenshots show the dialogs.
```

### After you submit

- Review usually takes from a few days to a few weeks. The dashboard emails you when it is approved or rejected.
- **To update:** raise "version" in manifest.json, run package-extension.ps1, and upload the new zip on the **Package** tab.
- People who installed the unpacked version, or the userscripts, should remove them once they install from the store. Otherwise every button appears twice.

### Version 3.1.0 release notes

- Learning assignment JSON import creates a new draft for review, not a submitted assignment.
- New Test export tool for Test Engine list and Questions and Answers print pages, with JSON, Excel, HTML, CSV, Storyline 360 and CSOD Edge Import outputs.
- Updated permissions, tool switches, privacy disclosures and release version.
- Verify publisher authorization, store screenshots and hosted privacy policy before submission.
