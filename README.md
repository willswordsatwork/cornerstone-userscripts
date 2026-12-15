# Cornerstone Reporting 2.0 settings userscripts

Userscripts that copy and document Cornerstone settings through files: two for Reporting 2.0 report settings, one for custom emails (ILT sessions, curricula, materials, online training and other learning objects), one that documents learning assignments and exports, imports and compares groups, and one that shows the direct MP4 link of a video. They also install together as one Chrome or Edge extension (see [Install](#install)).

| Script | What it adds |
|---|---|
| [csod-report-settings-export.user.js](csod-report-settings-export.user.js) | An **Export settings** button (bottom left) in the designer and viewer. It saves the report's last saved definition and its viewer preferences as `<…> (report <…>) settings <…>.json`. An **Export recipe** button writes step-by-step instructions for building the report by hand (see [Report recipe](#report-recipe)). |
| [csod-report-settings-import.user.js](csod-report-settings-import.user.js) | An **Import settings** button on every Reporting 2.0 page. It reads an export file and either creates a new report in My Reports or replaces the settings of the saved report open in the designer. |
| [csod-custom-emails.user.js](csod-custom-emails.user.js) | **Export emails** and **Import emails** buttons wherever Cornerstone edits custom emails, and **Export this email** and **Import into this email** on an open email. Export saves custom emails to `cornerstone-emails-<…>.json`; import adds them to another item or fills in the open email (see [Custom emails](#custom-emails)). |
| [csod-learning-assignments.user.js](csod-learning-assignments.user.js) | An **Export assignment details** button in the Learning Assignment Tool: on an Assignment Summary or a draft assignment editor page for that assignment, and on Manage Learning Assignments for every published or draft assignment you tick, with the criteria of each group in the user criteria. On Manage Learning Assignments, an **Import Assignment** button recreates an exported assignment as a new draft without submitting it (see [Learning assignments](#learning-assignments)). On the group pages, buttons to export one or many groups, import groups from a file as unpublished drafts, compare two exports and show which assignments use a group (see [Groups](#groups)). Exports save a readable HTML document, a JSON file, an Excel summary or any of them. |
| [csod-security-roles.user.js](csod-security-roles.user.js) | **Export Roles**, **Import Role(s)** and per-row **Export Role** links on Security Role Administration, plus **Export Role** on a role's own pages. Exports roles (general details, permissions, constraints, dynamic assignment and optional users) to HTML, JSON or Excel, and imports roles from JSON to create new roles or update existing ones (see [Security roles](#security-roles)). |
| [csod-mp4-video-link.user.js](csod-mp4-video-link.user.js) | A **Direct video link** box under the player on the Video Admin page, with the video's MP4 and HLS (.m3u8) links to copy or open (see [Video MP4 link](#video-mp4-link)). |

## Install

Use one of the two options below, not both. If both run, every button appears twice.

### As a Chrome or Edge extension

This folder is also an extension, and it is [in the Chrome Web Store](https://chromewebstore.google.com/detail/report-settings-toolkit-f/hmabamidjdfahghhpfpppnaneodcnfdb). [background.js](background.js) loads the scripts listed in [scripts.json](scripts.json), unchanged, into Reporting 2.0 pages, the LMS and Email Administration pages where custom emails are edited, the Learning Assignment Tool pages, the group pages and the Video Admin page, so the extension and the userscripts share one copy of the code.

It asks for two permissions: **storage**, to keep the settings, and **scripting**, to load only the scripts that are switched on (see [Settings](#settings)). It runs the scripts inside the page itself (`"world": "MAIN"`, Chrome 111 or later), because they read the session token the page holds, the same way a userscript manager runs them.

1. Open `chrome://extensions` (in Edge, `edge://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder, `cornerstone-userscripts`.
3. Reload Reporting 2.0. The buttons appear at the bottom left.

After you change a script, click the reload arrow on the extension's card, then reload Reporting 2.0.

#### Settings

Click the Copy Kit icon in the browser toolbar (pin it from the puzzle-piece menu), or open **Details > Extension options** on its card, to switch each tool on or off: report settings export, report settings import, custom emails, learning assignments and groups, and the video MP4 link. A tool that is off is not loaded at all. A change applies the next time a Cornerstone page loads, so reload any open page.

Every tool is on at first, and a tool added in a later version starts on. The choices are kept in Chrome's extension storage (`chrome.storage.sync`), so they follow you to other computers where you are signed in to the browser with sync on.

To add a script to the extension, add it to [scripts.json](scripts.json) with its pages; the settings page and the packaging script read the same list.

To give the extension to another administrator, run the packaging script. It copies only the extension's fourteen files (the manifest, scripts.json, background.js, the settings page's three files, the five scripts and three icons) to `dist\csod-report-settings-extension\` and zips them as `dist\csod-report-settings-extension-<version>.zip`:

```powershell
powershell -ExecutionPolicy Bypass -File .\package-extension.ps1
```

They unzip it and use **Load unpacked** on the unzipped folder. Your organization's browser policy may block extensions that do not come from the Chrome Web Store, or Developer mode itself. If so, ask IT to allow the extension. Publishing to the Web Store (or a private listing for the organization) needs the zip plus a developer account. Raise `"version"` in manifest.json when you share a new copy, so people can tell which one they have.

#### Chrome Web Store

The extension is listed as **Copy Kit for Cornerstone**. The name says what it works with, and the listing states that it is not an official Cornerstone product.

[store/](store/) holds everything a Web Store submission needs:

- [store/listing.md](store/listing.md): every field of the Developer Dashboard, ready to paste. It covers the description, category, single purpose, permission justification, data-usage answers, distribution and reviewer notes, plus a checklist to work through before you submit.
- [store/PRIVACY.md](store/PRIVACY.md): the privacy policy. The listing links to it here on GitHub. It covers group import and learning assignment import, both of which save new drafts in your portal without publishing or submitting them, so push any change to it before you submit a new version.
- [store/images/](store/images/): the 128 × 128 store icon, five 1280 × 800 screenshots (three of reports, one of the email import, and one showing where the buttons are), and the 440 × 280 and 1400 × 560 promo tiles. The screenshots show the real dialogs on fictional data, with no company data. The store takes at most five screenshots, so learning assignments and groups have none of their own.

Upload the zip that `package-extension.ps1` builds.

### As userscripts (Violentmonkey or Tampermonkey)

The scripts work in any userscript manager. They use `@grant none` and need no special permissions.

1. Install Violentmonkey or Tampermonkey in Edge or Chrome. If the manager's extension details page has an **Allow user scripts** switch, turn it on. Newer Chrome versions need this for userscripts to run.
2. Open the manager's dashboard and add a new script: in Violentmonkey, **+** then **New**; in Tampermonkey, **+**. Replace the template with a script's contents and save. Do this once for each script.
3. Reload Reporting 2.0.

To update a script, open it in the dashboard, replace its contents with the new file, and save. If you switch to the Chrome extension, turn the scripts off in the manager first.

## What gets copied

The scripts use the report builder's own API (`/reportarchitect/rctmetaaws/metaapi/v1`), with the session token the page already holds, so the file holds everything the builder saves:

- Data source (join map), title, description
- Columns, with renamed titles and aggregations
- Filters and exception filters, with AND/OR groups, operators, default values, and required, visible and editable flags
- Sorting, summary (grouping) and the chart
- Options: distinct rows, field prefix, report header, filter criteria, auto run, summary rows, grand summary, owner constraints, currency, publish to dashboards
- Sharing and the delivery schedule
- Viewer and snapshot (Excel) preferences

When it imports, the script removes every ID that belongs to the source report (filter, filter value, sort and share row IDs) so Cornerstone creates new ones. Columns are matched by column ID and entity ID, which are the same for every report in a portal.

## Calculated fields

A calculated field is stored in a report as a column ID, and each portal numbers its calculated fields separately. ID 815 in production can be a different field in pilot, or not exist there. So the export also saves the name and formula of each calculated field the report uses. Before saving, the import checks them against the calculated fields you can see in the portal you import into:

| Result | What the import does |
|---|---|
| Same ID and same name | Uses it as it is. |
| Same name under another ID | Switches the columns, filters, sorts and chart to that ID. |
| More than one field with the name | Leaves it out. |
| The ID belongs to a different field and no field has the name | Leaves it out, so the report does not quietly use the wrong field. |
| Not found | Leaves it out. |

Names are matched without regard to case or extra spaces. When a matched field's formula differs from the one in the file, the dialog says so but still uses the field.

When any field would be left out, the dialog lists it with the columns, filters, sorting and chart that use it. You must tick a box to import without it. Leaving out a filter keeps the AND/OR groups balanced. Leaving out a field the chart uses removes the chart.

### Creating missing calculated fields

When a field the report uses is not found, the dialog can offer **Create the missing fields here from the formulas in the file**. This needs a file from export version 1.3 or later, which also saves the fields that other fields' formulas use.

- Fields are created first, then the report is saved with their new IDs. A field that another field's formula uses is created first.
- Formulas store field references as `[entity].[column]`. References to calculated fields are switched to the IDs in this portal. Standard Cornerstone fields keep their IDs. Custom fields have different IDs in each portal, so the dialog warns when a formula uses one.
- When you import into another portal, the dialog warns about each field to be created whose formula contains the source portal's address (for example a deep link built on `https://yourportal.csod.com/...`). Links from those fields would still lead to the source portal. The result message repeats the warning, so you can fix those formulas in Reporting 2.0 afterwards.
- New fields are private to you. Tick **Make them public** to keep the source's public setting. Public fields appear in everyone's field list.
- A field is not offered when its name matches more than one field here, when the file has no formula for it, or when its formula needs another field that cannot be found or created. The dialog gives the reason, and the field is left out as before.
- If Cornerstone rejects a formula, the import stops before the report is saved. The message names any fields already created; they are kept, so delete them in Reporting 2.0 if you do not need them.

Files from an earlier export (version 1.0) have no formulas. They are matched by name only, from each column's default title. Private calculated fields that belong to someone else are not visible to you, so they count as not found.

## Report recipe

**Export recipe** writes instructions that another administrator can follow to build the report by hand, without a userscript. Use it to post how a report is set up (for example in the Cornerstone community) or to document a report. It covers, in order:

1. **Before you start**: the data source, the report's size, and any custom fields it uses, with each field's type. Custom fields exist per portal, so the reader must find or create an equivalent.
2. **Create the calculated fields**: name, description, output format, decimal points, time zone and public settings, and the formula. Fields come in the order to create them, so a field another formula uses comes first. Formulas are rewritten from IDs (`[42].[-76]`) to the names the formula editor accepts (`[Transcript].[Transcript Completed Date]`). Any reference it cannot name stays as an ID and is listed. A formula with a web address in it gets a note to change the address.
3. **Create the report**, **Add the columns** (with renamed titles and aggregations), **Add the filters** (operators, default values, AND/OR, parentheses, required/hidden/locked flags, plus a `Logic: (1 OR 2) AND 3` line), sorting, summary, chart and report options, then **Save the report** with its title and description. Reporting 2.0 sets the data source from the fields, so the recipe does not ask the reader to choose one. It names the data source to pick only for when Reporting 2.0 asks on the first save, which happens when more than one data source fits.
4. The exporting user's viewer and snapshot settings, then sharing and delivery, all optional. Sharing and delivery give counts only, never names.

Filter values are shown by name. The script looks up list labels (for example `Active` rather than `1`), training titles and organizational units through the same services the report builder uses. Fields are named as `Section > Field`, the way the designer's field list groups them.

**Detail** has two levels. Your browser remembers which one you chose.

- **Step-by-step instructions**: everything above, for someone new to building reports. See [sample-recipe.md](sample-recipe.md).
- **Settings only (for experienced admins)**: the same settings, about half as long. It has no steps, explanations, "Create" or "Save" instructions. The data source, description and export date go in a list under the title. Each calculated field's settings fit on one line above its formula. Download saves it as `… settings summary`. See [sample-settings-summary.md](sample-settings-summary.md).

The dialog offers three formats:

- **Formatted**: best for forum posts, email and Word. **Copy** keeps headings, lists and tables when you paste into a rich text editor. **Download** saves an `.html` file.
- **Markdown**: downloads as `.md`.
- **Plain text**: downloads as `.txt`.

**Leave out people's names** is on by default: people chosen in user filters appear as "2 people (names left out)". **Include field IDs** adds `[section].[field]` IDs. They help within one portal; standard field IDs are the same in every portal, but custom and calculated field IDs are not.

Check the recipe before you post it: it names the trainings, organizational units and other values in the filters, and every formula.

## Import options

- **A new report**: created in My Reports with the title you enter.
- **The report open now**: replaces every setting of the saved report open in the designer. Unsaved changes in the designer are lost.
- **Copy sharing**: on by default. When it is off, a new report is not shared and a replaced report keeps its current sharing.
- **Copy delivery schedule**: off by default, because the copy would email the same people on the same schedule.
- **Copy viewer and snapshot settings**: copies the snapshot/Excel settings (report header, filter criteria, grand summary, notify, row count) and the viewer settings (auto refresh, filters, chart, grid). Saved filter and sort choices in those preferences are not copied. Preferences belong to you, not to the report, so other people who open the report keep their own.
- **Choose items before importing**: changes **Import** to **Next**, which opens a second step. Your browser remembers this choice.

The second step lists every column, filter, exception filter, sort, summary row, the chart, the description and each report option, each with a checkbox. Every section has **All** and **None**. Nothing is saved until you click **Import** there. **Back** returns to the first step and keeps your ticks, and **Cancel** stops without saving.

- An unticked filter is removed with its AND/OR groups kept balanced.
- An unticked report option or description keeps the value of the report being replaced. A new report gets the builder's default.
- A sort, summary row or chart that needs an unticked column is greyed out and left out.
- You must keep at least one column.

## Limits

- Export saves the **last saved** version. Save the report first.
- Between portals (for example production and pilot), custom fields and the people, OUs and trainings named in filters and shares may not exist. The import dialog warns when a file comes from another portal. Only calculated fields are matched; the rest is not checked.
- The import creates calculated fields only when you tick the box to create them.
- Conditional column colors (palettes) are stored separately and are not copied.
- If Cornerstone changes the API, an import shows the server's error message and saves nothing.

## Tested

The scripts were built from the report builder's code (Reporting 2.0 version 26.3.1) and tested in December 2026.

| Feature | Tested |
|---|---|
| Export, and import as a new report | Live portal |
| Calculated fields found by name in the same portal | Live portal |
| Creating missing calculated fields in another portal | Live portal |
| Choosing items before importing | Live portal |
| Report recipe, including all name lookups | Live portal |
| Chrome extension: export, recipe and import | Live portal |
| Switching a calculated field to another ID, leaving out missing fields | Offline tests only |
| Copying viewer and snapshot preferences | Offline tests only |
| Recipe lookups for training, OU and custom-field names | Offline tests only |
| **Replace the report open now**, copying the delivery schedule | Not yet tested |

If a recipe lookup fails, the recipe shows that value by ID, and the browser console names the lookup.

## Custom emails

Cornerstone uses one shared email editor wherever custom emails are set up. The script runs on every LMS and Email page and adds its buttons wherever that editor is shown. It has been checked against:

| Area | Page |
|---|---|
| ILT session, Emails step | `/LMS/ILT/NewUI/session_create_email.aspx` |
| Curriculum, Emails | `/LMS/Admin/Curricula/NewUI/Emails.aspx` |
| Material, Emails | `/LMS/Admin/Material/NewUI/Emails.aspx` |
| Online course or other training, combined editor | `/LMS/Admin/NewUI/ManageTrainingEditCombined.aspx` |
| Email Administration, one admin email | `/Email/AdminEmailEdit.aspx` |

An admin email under **Email Administration** is a single email, not a list, so it gets only the one-email buttons (see [One email at a time](#one-email-at-a-time)). Other pages with the same editor (an ILT event, for example) should work too. Files can move between areas: for example, export from one curriculum and import into another, or into a session. Each area offers its own triggers and recipient roles. Emails on a trigger the target lacks are unticked, and recipients it doesn't offer are listed for you to add by hand.

Two buttons appear above the email options.

- **Export emails** opens each email in the list in the background, reads its form and saves all of them to one JSON file. For each email it records the trigger, title, active state, From and Reply-To addresses, type, timing (for reminders), language, condition, Send To, Cc, availability, subject, format and body. The page on screen does not change. Export reads only the emails listed on the page, so the item must use **Custom Emails** and its emails must be showing (expand any collapsed triggers first).
- **Import emails** reads that file on another session, curriculum or other item and lists its emails. An email is unticked if this item already has an email with the same title on the same trigger, or doesn't have that trigger at all. For each ticked email the script does what you would do by hand: **Add Email** on the trigger, then add the recipients, Cc and availability, then fill in the rest and **Save**.

If the item uses **System Defaults** or **No Emails**, Cornerstone doesn't show the triggers on the page. The script then switches to **Custom Emails** in the background before it opens the list, so it can match triggers and spot the default emails Cornerstone copies in. Nothing changes on screen unless you click **Import**. The page then reloads and shows what was added, skipped or failed, and anything left to do by hand.

At the bottom of the import list, **Turn off emails that are not in the file** unticks **Active** for every email in this item that is on but isn't in the file. Emails are matched by trigger and title. Use it when the file should be the item's whole set of emails, for example to turn off the default emails Cornerstone copies in when an item switches to Custom Emails. The emails are only turned off, not removed, and the result lists them. You can tick this option without choosing any emails to import.

While an export or import runs, a **Cancel** button appears next to the progress text. It stops after the email in progress, so Cornerstone is never left halfway through an email. A cancelled export offers to download the emails read so far. A cancelled import keeps the emails already added, lists the rest as not added, and turns nothing off.

After an import, check the emails, then click **Save** or **Next** on the session, curriculum or training as usual.

### One email at a time

When an email is open (after **Edit** or **Add Email**), two other buttons appear above its form:

- **Export this email** saves the open email, including edits you have not saved yet, as `cornerstone-emails-<…>.json`. It doesn't need to send anything to Cornerstone.
- **Import into this email** fills in the open form from a file. If the file holds more than one email, you pick one (the one for the same trigger is chosen first). The script adds the recipients, Cc and availability, sets the other fields, and reloads the form with everything filled in. **It does not save the email**: check the form, then click **Save**. If the email already has recipients, they stay and the file's recipients are added to them.

You can import a file into an email on a different trigger. Anything that trigger doesn't offer, such as a recipient role or reminder timing, is skipped and listed. Files from **Export this email** also work with **Import emails** on the list, and the other way round.

The page has no API, so the script uses the same form posts as the page's own buttons. Some things it can't copy:

- **Named people** in Send To or Cc are picked through a user search popup, and the page shows only their name, not their user ID. The import lists them, so you can add them by hand. Roles such as Student, Session instructors or Session attendees are copied.
- **Availability** is copied by OU ID, so only within the same portal. From another portal, the import lists the OUs for you to set by hand.
- If a trigger's form lacks a field the source had (for example, the reminder timing), that field is skipped and the import lists it.

The export file contains the emails' full text and the names of anyone in Send To or Cc. `.gitignore` keeps `*cornerstone-emails*.json` and `*session-emails*.json` (the name older versions used) out of the repository.

## Learning assignments

The script adds an **Export assignment details** button to three pages of the Learning Assignment Tool (**Admin > Tools > Learning Assignment Tool**):

| Page | What the button exports |
|---|---|
| **Assignment Summary** (View Summary on an assignment) | That assignment. The button is under its title. |
| **Draft assignment editor** (Create/Edit Assignment) | That draft assignment. The button sits on the title row at the top right. |
| **Manage Learning Assignments** | Every published or draft assignment you tick. A box appears to the left of each title, with **Select all on this page** and **Clear selection** next to the button. Ticks are kept while you search, filter and change page in the same tab. The bar sits on its own line above the list, and also holds **Import Assignment**, **Compare Exports** and **Group Usage** (see [Groups](#groups)). |


The export dialog asks what to include and how to save it:

- **Group criteria** (on each time): read the criteria of each group in the user criteria (see [Group criteria](#group-criteria)). This needs **Groups Redesign** turned on in the portal; the old groups pages can't be read, so turn it off there.
- **HTML document**: readable, one section per assignment with a contents list at the top, and it prints with each assignment on its own page.
- **One file per assignment, in a zip** (when you export several): saves one zip file instead. It holds the whole document as the preview shows it, each assignment as its own HTML file named `<…>.html`, and the JSON file when that is ticked.
- **JSON file**: every value, for comparing assignments or processing them elsewhere.
- **Excel summary**: an `.xlsx` workbook with one row per assignment, for Excel, Power BI or a database (see [Excel summary](#excel-summary)).

The format choice is remembered. When the export finishes, a preview shows the HTML document. Nothing is saved until you click **Save** there; **Close without saving** discards it. Files are named `learning-assignment <…>` for one assignment and `learning-assignments <…>` for several (`.html`, `.zip`, `.json` or `.xlsx`).

For each assignment the export records:

- **Summary:** title, description, ID, status (Active, Inactive, Processed…), type, recurrence, created date and by, the number of training items and assigned users, the training progress counts on the day you export, and, from the list page, the source.
- **Removal and re-assignment settings** (dynamic assignments): dynamic removal, remove in-progress training, remove child LOs, dynamic reassignment, re-assign latest version.
- **Setup:** every training item with its type, provider, current version, training hours, price and description, plus the comment.
- **Options:** assignment type, workflow, enforce prerequisites, and the email settings.
- **Schedule:** processing start date, frequency and end date, training start and due dates, and recurrence.
- **Users:** each user criterion (group, organizational unit or user) with its ID, type, parent, owner, status, description and whether subordinates are included, plus assign new occurrence and maintain progress.
- **Group criteria** (unless you turn it off): for each group in the user criteria, the group's own details, dynamic criteria and manually added or excluded members (see [Group criteria](#group-criteria)).
- **Modification history:** every entry.

Learners are not exported, only the counts.

The page has no API for this, and its sections load only when you expand them. So the script opens each Assignment Summary in a hidden frame, clicks each section's expand link, waits for it to load, pages through the training (Setup shows six at a time), and reads what Cornerstone shows. It only reads: it never clicks Copy, Edit or a toggle, and the page you are on stays as it was. An assignment takes a few seconds, longer with many training items.

A **Cancel** button stops the export, and you can save the assignments read so far. When you export several from Manage Learning Assignments, a **Skip this assignment** button next to it stops reading the current assignment, including its group criteria, and goes on to the next one. A skipped assignment is listed in the files, marked as skipped, without its details.

For a draft assignment, Cornerstone opens the editor wizard instead of an Assignment Summary. The script opens the draft in a hidden frame, reads the training cards on Setup and the user criteria cards on Users, and clicks **Next** through to Confirm to read Options, Schedule and the summary counts. It never clicks Save Draft, Submit, Edit or any toggle, and leaves the open editor untouched.

Labels and values are taken as Cornerstone shows them, so settings it adds later still appear. If a section doesn't open, the export keeps the rest and notes what is missing. Training descriptions are as long as the page shows them; Cornerstone shortens long ones.

### Import Assignment

On **Manage Learning Assignments**, **Import Assignment** reads a JSON file saved by **Export assignment details** and recreates an assignment in your portal as a new draft. **It clicks Save Draft and never submits the assignment.**

- Choose the assignment (if the file holds several) and enter a title for the new draft (the original title with " (copy)" added at first).
- The script opens a blank **Create Assignment** page in a hidden frame and fills the wizard steps the way you would by hand:
  - **Setup:** sets Standard or Dynamic type, searches the Training picker for each training item (matched by training ID, then title and type), and enters the title and description.
  - **Options:** sets **Training Assignment Workflow**.
  - **Schedule:** sets a future specific **Due Date** (dates in the past or relative dates are skipped and listed for you to set in the draft).
  - **Users:** opens **Select Users**, switches to each criterion's type (Group, organizational unit or Users), searches and ticks each item, and sets **Assign New Occurrence** if it was on.
  - **Save Draft:** saves the draft and shows a summary listing everything set automatically and anything left to finish or verify by hand (such as dynamic recurrence and removal settings, non-default email settings, Training Start Date, relative or past due dates, or any training or user criterion that could not be found or matched uniquely).

Reload **Manage Learning Assignments** after the import finishes to open, review and submit the draft yourself. It never edits, submits or deletes existing assignments.

### Group criteria


Groups are kept in a separate part of Cornerstone, the **Manage Groups** and **View Group** pages (addresses starting `/ui/acl-admin-ui/app`). These are the pages of **Groups Redesign**; a portal still on the old groups interface has no such pages, and the export notes under each group that it couldn't be read.

For each group in an assignment's user criteria, the export finds the group by its Group ID and reads it through the Groups API (see [How groups are read](#how-groups-are-read)):

- **Details:** title, description, status, freeze group processing, Group ID, parent, owner, creator, created date, member count and when it was last processed, and exclude absent members.
- **Dynamic criteria:** each section, and in it each criterion's field, operator and values, joined by AND. A user who matches every criterion in any one section is a member. Groups read through the API also save Cornerstone's IDs for each field, operator and value, which **Import Group(s)** uses.
- **Manually added and manually excluded members:** each person's name, user ID, user name and manager. A group built by hand (a cohort, say) is defined by these people, so they are part of the export. Members who belong through the dynamic criteria are not listed, only the count.

A group used by several assignments is read once per export. If a group can't be found or read, the export keeps the rest and says so under that group.

The files name the people who created or changed each assignment, group owners and creators, any users in the user criteria, and the people added to or excluded from groups by hand.

## Groups

On the group pages (**Groups Redesign**), the same script adds:

| Page | Buttons |
|---|---|
| **Manage Groups** | **Export Groups**, **Import Group(s)**, **Compare Exports** and **Group Usage**, on a line under the page title. Each row's **Row Actions** menu (**…**) also gets **Export Group**, after View Modification History. |
| **View Group** | **Export Group** and **Find Assignments Where Used**, under the page title. |

### Export Group and Export Groups

- **Export Group** (on a group's page, or in a row's Row Actions menu) exports that group alone, with the same details, criteria and members as [Group criteria](#group-criteria).
- **Export Groups** opens a list of groups, 50 to a page, with each one's Group ID and parent. Search by title or Group ID, page through with **Previous** and **Next**, and tick the groups you want, or use **Select all on this page** and **Clear selection**. Ticks are kept while you search and change page. **Active groups only** is ticked at first; untick it to include inactive groups, which are labelled **Inactive**. Then click **Export N groups**.

Both save HTML, JSON, an Excel summary or any of them, after the same preview. Files are named `group <…>` for one group and `groups <N> <date>` for several. If a group in an Export Groups run can't be read, it is listed in the file with the reason, and the rest are exported.

### Import Group(s)

**Import Group(s)** reads a group export, or an assignment export saved with group criteria, and creates new groups with the same dynamic criteria, settings, parent, owner and people added or excluded by hand. **It saves each group as a draft and never publishes it.**

- **One group:** you give it a title and a Group ID (the original with " (copy)" added, at first). If the file holds several groups, you choose to import one or all of them.
- **All the groups in a file:** a list shows each group with its own title and Group ID, which you can change. **Apply to all Group IDs** sets the ending of every Group ID at once (" (copy)", " (test)"…). Untick any you don't want. Two ticked groups can't share a Group ID.

Before anything is saved, each group is checked:

- The Group ID isn't already used by a group or a draft.
- Every field and operator exists in this portal, and every value is checked by name against the file. Files from version 1.9.0 on carry Cornerstone's IDs, so the source group doesn't have to exist; older files take the IDs from the source group, which must still exist in this portal.
- Each person added or excluded by hand is found by user ID and checked against their user name, or looked up by user name or name. If anyone can't be found, or an ID belongs to someone else, the group is not saved.
- The parent and owner are matched by name. If either can't be matched, the draft is saved without it and a note tells you to set it.
- Cornerstone counts the new group's members, shown next to the count when the file was exported.

A group that passes is marked ready, one that doesn't is marked ✗ with the reasons, and nothing is saved yet. **Save as draft** (or **Save N drafts**) then saves only the ready ones; if a save fails, the others carry on and **Try again** appears. Find the drafts among the drafts in Manage Groups, check them, and publish them there yourself.

Groups with dynamic excluded-member criteria are not imported. (Portals without a separate excluded-criteria area use "is not" criteria inside a section, which import normally.)

### Compare Exports

**Compare Exports** (on Manage Groups and Manage Learning Assignments) compares two JSON exports: two group exports, or two assignment exports. Choose a **Before** file and an **After** file, click **Compare**, and the report opens in a preview; **Save report** downloads it as HTML.

- Groups are matched by internal ID, then Group ID, then title; assignments by ID, then title. If each file holds one, they are compared with each other even when nothing matches, so you can compare a group with its copy.
- For groups it lists changed settings (before and after), criteria added or removed, values added or removed within a criterion, operator changes, sections added or removed, and people added or removed by hand. Sections are matched by their contents, so reordering or renumbering doesn't count as a change.
- For assignments it lists training added or removed and changes on a training's card, user criteria added or removed, option, schedule and removal-setting changes, and the comparison of each group used in both.
- Member counts, last processed and progress are listed separately as **Also changed**. History, notes and IDs are ignored.

It reads only the two files. Nothing in Cornerstone is read or changed.

### Group Usage and Find Assignments Where Used

These show which assignments use a group, worked out from assignment export files you choose (several at once). A group counts as used when an assignment's user criteria include "All users in Group: …".

- **Group Usage** (on Manage Groups and Manage Learning Assignments) lists every group the files use, how many assignments use each, and which ones, with inactive assignments labelled. Save it as HTML or as an Excel sheet with one row per group and assignment.
- **Find Assignments Where Used** (on a group's page) lists the assignments that use that group, in a window titled **Assignments Using This Group**. Save it as HTML.

The report shows each file's export date: assignments created or changed since then are not included. When the same assignment is in several files, the newest export is used. Files that aren't assignment exports are skipped and listed.

### How groups are read

Groups are read through Cornerstone's Groups API (`core-group-ui-bff/v1` on Cornerstone's API host, for example `us.api.csod.com`), with the sign-in token the group pages hold, making the same requests those pages make: the group's details, criteria, manually added and excluded members, the names of fields, operators and values, and people's details. The token is used only for these requests and never saved.

If the API can't describe a group fully (a criterion on a field other than an organizational unit, say, or an answer in a form the script doesn't know), the script reads the group's page instead, in a hidden frame or the page you are on, and the export notes why. The JSON shows how each group was read (`"readFrom": "api"` or `"page"`).

Import writes only two things, and only after you click **Save as draft**: a member preview (`POST previews`) and the draft (`POST drafts`). It never publishes, changes or deletes a group.

## Excel summary

Every export dialog offers an **Excel summary** (`.xlsx`) next to HTML and JSON. It is off at first, and the choice is remembered. The preview lists each sheet with its number of rows.

| Sheet | One row per |
|---|---|
| **Assignments** | Assignment: ID, title, status, type, recurrence, counts, created by and date, training, user criteria, groups, options, schedule, removal settings, a column per progress figure, warnings and address. |
| **Training** | Training item in each assignment, with its type, details and link. |
| **User Criteria** | Criterion in each assignment, and whether its group was read. |
| **Groups** | Group: Group ID, parent, owner, active, frozen, member count, numbers of sections, criteria and people added or excluded, the criteria in plain text (`(A AND B) OR (C)`), and, in assignment exports, which assignments use it. |
| **Group Criteria** | Criterion: section, field, operator, values and value IDs. |
| **Group Members** | Person added or excluded by hand: name, ID, user name and manager. |

Assignment exports have all six sheets (the group sheets only with group criteria); group exports have the three group sheets. The sheets share keys (Assignment ID, and each group's Internal ID and Group ID), so Power BI or a database can join them. Each sheet has a bold, frozen header row and filters. Counts are numbers; IDs stay text.

`.gitignore` keeps `learning-assignment*.json`, `learning-assignment*.html`, `group *.json` and `group *.html` out of the repository. Add `groups *`, `*.xlsx`, `comparison *.html`, `group usage *` and `where used *` too, since those files hold the same data.

## Security roles

`csod-security-roles.user.js` (`v0.4.0`) exports Cornerstone security roles to JSON, a readable HTML document and an Excel workbook (with a preview before saving), and imports roles back from JSON to create new roles or update existing ones.

It runs on `/Security/*` and `/security/*`, adding **Export Roles**, **Import Role(s)** and a per-row **Export Role** link on **Security Role Administration** (`SecurityRoleAdmin.aspx`), plus **Export Role** on a role's own General, Users and Assignment Rules pages.

### Exporting roles

Export is read-only: it opens each role's edit wizard (`CurrMode=2`) in the background, walks **General -> Permissions -> Constraints** and posts **Cancel** so it never saves. It also reads **Dynamic Assignment** (and optionally every page of **Users**) from `SecurityRoleUsers.aspx`.

- **Inherited permissions:** Inheritance runs upward from child roles to parent roles. Permissions inherited from a child role are flagged with `inheritedFromChild: true` in the JSON and tagged `from child role` in HTML and Excel.
- **Formats:** Choose any combination of **HTML**, **JSON** and **Excel** (sheets for Roles, Permissions, Constraints, Dynamic Assignment and optionally Users). A sandboxed HTML preview opens before anything is saved.

### Importing roles

Click **Import Role(s)** on **Security Role Administration** and pick an exported `.json` file. For each role in the file, choose **Create new role** or **Update** an existing role, and edit the **Name** and **ID** (`txtRef`) before running. When the JSON comes from a different portal (such as Pilot to Production), the dialog shows a cross-portal notice and matches **Parent Role**, **Category**, **Permissions**, **Constraints** and **Dynamic Assignment Rules** by title/name instead of portal IDs.

- **General details:** Sets Name, ID, Category, Description, Active status (new roles only) and Parent Role:
  - Uses the saved Parent Role ID for **System Administrator** (`-1`) or same-portal imports.
  - On cross-portal imports, resolves Parent Role by exact title — checking visible roles on **Security Role Administration** first, then searching the Parent Role picker pop-up (`SecurityRoleAdminSelect.aspx`, active roles first, then inactive). If zero or multiple exact matches exist, it defaults to **System Administrator** so Step 1 can submit and logs the details in **Manual follow-up**.
- **Permissions:** Adds missing direct permissions through the `SecurityPermissions.aspx` pop-up (preferring title matching across portals) and syncs checkboxes on the Permissions step. Permissions marked `inheritedFromChild: true` are skipped so they remain managed by child roles. If Cornerstone blocks **Next** because a permission requires a missing prerequisite, the script unticks the blocked permission(s), logs them in **Manual follow-up** and continues to Constraints and Save.
- **Constraints (optional, ticked by default):** Applies missing general and per-permission constraints via `AddGeneralConstraints.aspx`:
  - **User-relative constraints** (such as *Restrict to User's Division* or *Restrict to User Self And Subordinates*).
  - **Group constraints** (`SPECIFIC_OU_128`), resolved automatically through Cornerstone's Groups API (`core-group-ui-bff/v1/groups`), preserving **Include Subordinates**.
  - **Other OU constraints** (Division, Location, Position, Grade, Cost Center and custom OUs), resolved through Cornerstone's two-step `SelectOrgUnits.aspx` picker, preserving **Include Subordinates**.
- **Dynamic assignment rules (opt-in, unticked by default):** Adds missing rules via `SecurityRoleAssignmentRules.aspx` (using the Groups API for Groups and `SelectOrgUnits.aspx` for other OU types), sets **Include Subordinates**, ticks **Dynamically Assign** and saves. Left unticked by default because saving rules assigns matching users immediately.

### Import options

- **Create new roles as inactive** (default on): Keeps newly created roles inactive until you review them. Ignored when updating an existing role.
- **Additive only (when updating):** Preserves existing permissions on the target role that are not in the JSON file.
- **Dry run:** Walks the selected steps and cancels without saving.
- **Copy log:** Copies the full run log (including any manual follow-up items) to the clipboard.

### What import skips (logged as manual follow-up)

- **Unresolved or ambiguous parent role:** On cross-portal imports, if the parent role is not found on the target portal or has multiple exact-name matches, the script defaults to **System Administrator** and lists the missing name or matching Role IDs in the log.
- **Missing or prerequisite-blocked permissions:** Any permission that could not be added (or was unticked to clear a prerequisite validation error) is listed in the log to add by hand.
- **Non-OU specific constraints:** Constraints tied to a specific Provider, Instructor, Facility, Training Item, User or Employee Relationship are skipped and listed in the log.
- **Assigned users:** Named user lists are exported for reference only and are not imported.



## Video MP4 link

On the Video Admin page (**LMS/Video/Admin/VideoAdminAdd.aspx**, where you add or edit a video), the script adds a **Direct video link** box under the player. It shows:

- the file name the video was uploaded as and the name Cornerstone stored it under,
- the **MP4** link and the **HLS stream (.m3u8)** link, each with **Open** and **Copy**,
- when the links expire. They carry a signed token from Cornerstone's video host, so reload the page for fresh links.

It reads the links from the player settings already in the page and sends nothing anywhere. Anyone who has a link can play the video until it expires, so share it with care.

## Support

Report problems or ask questions on the [Issues page](https://github.com/willswordsatwork/cornerstone-userscripts/issues). Do not attach export files or recipes from your portal unless you have checked them: they can name trainings, organizational units, formulas and people.

This is an independent tool. It is not affiliated with, endorsed by or supported by Cornerstone OnDemand, Inc. Cornerstone is a trademark of its owner.

## License

[MIT](LICENSE). You may use, copy, change and share the scripts, including in your own tools, as long as you keep the copyright and license notice.
