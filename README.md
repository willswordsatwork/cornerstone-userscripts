# Cornerstone Reporting 2.0 settings userscripts

Userscripts that copy and document Cornerstone settings through files: two for Reporting 2.0 report settings, one for custom emails (ILT sessions, curricula, materials, online training and other learning objects), one that documents learning assignments, and one that shows the direct MP4 link of a video. They also install together as one Chrome or Edge extension (see [Install](#install)).

| Script | What it adds |
|---|---|
| [csod-report-settings-export.user.js](csod-report-settings-export.user.js) | An **Export settings** button (bottom left) in the designer and viewer. It saves the report's last saved definition and its viewer preferences as `<title> (report <id>) settings <date>.json`. An **Export recipe** button writes step-by-step instructions for building the report by hand (see [Report recipe](#report-recipe)). |
| [csod-report-settings-import.user.js](csod-report-settings-import.user.js) | An **Import settings** button on every Reporting 2.0 page. It reads an export file and either creates a new report in My Reports or replaces the settings of the saved report open in the designer. |
| [csod-custom-emails.user.js](csod-custom-emails.user.js) | **Export emails** and **Import emails** buttons wherever Cornerstone edits custom emails, and **Export this email** and **Import into this email** on an open email. Export saves custom emails to `cornerstone-emails-<date>.json`; import adds them to another item or fills in the open email (see [Custom emails](#custom-emails)). |
| [csod-learning-assignments.user.js](csod-learning-assignments.user.js) | An **Export assignment details** button in the Learning Assignment Tool: on an Assignment Summary for that assignment, and on Manage Learning Assignments for every assignment you tick, with the criteria of each group in the user criteria. On a group's page, an **Export group criteria** button. Each saves a readable HTML document, a JSON file, or both (see [Learning assignments](#learning-assignments)). |
| [csod-mp4-video-link.user.js](csod-mp4-video-link.user.js) | A **Direct video link** box under the player on the Video Admin page, with the video's MP4 and HLS (.m3u8) links to copy or open (see [Video MP4 link](#video-mp4-link)). |

## Install

Use one of the two options below, not both. If both run, every button appears twice.

### As a Chrome or Edge extension

This folder is also an extension, and it is [in the Chrome Web Store](https://chromewebstore.google.com/detail/report-settings-toolkit-f/hmabamidjdfahghhpfpppnaneodcnfdb). [background.js](background.js) loads the scripts listed in [scripts.json](scripts.json), unchanged, into Reporting 2.0 pages, the LMS and Email Administration pages where custom emails are edited, the Learning Assignment Tool pages, the group pages and the Video Admin page, so the extension and the userscripts share one copy of the code. It asks for two permissions: **storage**, to keep the settings, and **scripting**, to load only the scripts that are switched on (see [Settings](#settings)). It runs the scripts inside the page itself (`"world": "MAIN"`, Chrome 111 or later), because they read the session token the page holds, the same way a userscript manager runs them.
1. Open `chrome://extensions` (in Edge, `edge://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder, `cornerstone-userscripts`.
3. Reload Reporting 2.0. The buttons appear at the bottom left.

After you change a script, click the reload arrow on the extension's card, then reload Reporting 2.0.

#### Settings

Click the Copy Kit icon in the browser toolbar (pin it from the puzzle-piece menu), or open **Details > Extension options** on its card, to switch each tool on or off: report settings export, report settings import, custom emails, learning assignments and groups, and the video MP4 link. A tool that is off is not loaded at all. A change applies the next time a Cornerstone page loads, so reload any open page. Every tool is on at first, and a tool added in a later version starts on.

The choices are kept in Chrome's extension storage (`chrome.storage.sync`), so they follow you to other computers where you are signed in to the browser with sync on. To add a script to the extension, add it to [scripts.json](scripts.json) with its pages; the settings page and the packaging script read the same list.

To give the extension to another administrator, run the packaging script. It copies only the extension's fourteen files (the manifest, scripts.json, background.js, the settings page's three files, the five scripts and three icons) to `dist\csod-report-settings-extension\` and zips them as `dist\csod-report-settings-extension-<version>.zip`:

```powershell
powershell -ExecutionPolicy Bypass -File .\package-extension.ps1
```

They unzip it and use **Load unpacked** on the unzipped folder. Your organization's browser policy may block extensions that do not come from the Chrome Web Store, or Developer mode itself. If so, ask IT to allow the extension. Publishing to the Web Store (or a private listing for the organization) needs the zip plus a developer account.

Raise `"version"` in manifest.json when you share a new copy, so people can tell which one they have.

#### Chrome Web Store

The extension is listed as **Copy Kit for Cornerstone**. The name says what it works with, and the listing states that it is not an official Cornerstone product. [store/](store/) holds everything a Web Store submission needs:

- [store/listing.md](store/listing.md): every field of the Developer Dashboard, ready to paste. It covers the description, category, single purpose, permission justification, data-usage answers, distribution and reviewer notes, plus a checklist to work through before you submit.
- [store/PRIVACY.md](store/PRIVACY.md): the privacy policy. The listing links to it here on GitHub.
- [store/images/](store/images/): the 128 × 128 store icon, five 1280 × 800 screenshots (three of reports, one of the email import, and one showing where the buttons are), and the 440 × 280 and 1400 × 560 promo tiles. The screenshots show the real dialogs on fictional data, with no company data.

Upload the zip that `package-extension.ps1` builds.

### As userscripts (Violentmonkey or Tampermonkey)

The scripts work in any userscript manager. They use `@grant none` and need no special permissions.

1. Install Violentmonkey or Tampermonkey in Edge or Chrome. If the manager's extension details page has an **Allow user scripts** switch, turn it on. Newer Chrome versions need this for userscripts to run.
2. Open the manager's dashboard and add a new script: in Violentmonkey, **+** then **New**; in Tampermonkey, **+**. Replace the template with a script's contents and save. Do this once for each script.
3. Reload Reporting 2.0.

To update a script, open it in the dashboard, replace its contents with the new file, and save.

If you switch to the Chrome extension, turn the scripts off in the manager first.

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

Names are matched without regard to case or extra spaces. When a matched field's formula differs from the one in the file, the dialog says so but still uses the field. When any field would be left out, the dialog lists it with the columns, filters, sorting and chart that use it. You must tick a box to import without it. Leaving out a filter keeps the AND/OR groups balanced. Leaving out a field the chart uses removes the chart.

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

**Leave out people's names** is on by default: people chosen in user filters appear as "2 people (names left out)". **Include field IDs** adds `[section].[field]` IDs. They help within one portal; standard field IDs are the same in every portal, but custom and calculated field IDs are not. Check the recipe before you post it: it names the trainings, organizational units and other values in the filters, and every formula.

## Import options

- **A new report**: created in My Reports with the title you enter.
- **The report open now**: replaces every setting of the saved report open in the designer. Unsaved changes in the designer are lost.
- **Copy sharing**: on by default. When it is off, a new report is not shared and a replaced report keeps its current sharing.
- **Copy delivery schedule**: off by default, because the copy would email the same people on the same schedule.
- **Copy viewer and snapshot settings**: copies the snapshot/Excel settings (report header, filter criteria, grand summary, notify, row count) and the viewer settings (auto refresh, filters, chart, grid). Saved filter and sort choices in those preferences are not copied. Preferences belong to you, not to the report, so other people who open the report keep their own.
- **Choose items before importing**: changes **Import** to **Next**, which opens a second step. Your browser remembers this choice. The second step lists every column, filter, exception filter, sort, summary row, the chart, the description and each report option, each with a checkbox. Every section has **All** and **None**. Nothing is saved until you click **Import** there. **Back** returns to the first step and keeps your ticks, and **Cancel** stops without saving.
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
- **Import emails** reads that file on another session, curriculum or other item and lists its emails. An email is unticked if this item already has an email with the same title on the same trigger, or doesn't have that trigger at all. For each ticked email the script does what you would do by hand: **Add Email** on the trigger, then add the recipients, Cc and availability, then fill in the rest and **Save**. If the item uses **System Defaults** or **No Emails**, Cornerstone doesn't show the triggers on the page. The script then switches to **Custom Emails** in the background before it opens the list, so it can match triggers and spot the default emails Cornerstone copies in. Nothing changes on screen unless you click **Import**. The page then reloads and shows what was added, skipped or failed, and anything left to do by hand.

At the bottom of the import list, **Turn off emails that are not in the file** unticks **Active** for every email in this item that is on but isn't in the file. Emails are matched by trigger and title. Use it when the file should be the item's whole set of emails, for example to turn off the default emails Cornerstone copies in when an item switches to Custom Emails. The emails are only turned off, not removed, and the result lists them. You can tick this option without choosing any emails to import.

While an export or import runs, a **Cancel** button appears next to the progress text. It stops after the email in progress, so Cornerstone is never left halfway through an email. A cancelled export offers to download the emails read so far. A cancelled import keeps the emails already added, lists the rest as not added, and turns nothing off.

After an import, check the emails, then click **Save** or **Next** on the session, curriculum or training as usual.

### One email at a time

When an email is open (after **Edit** or **Add Email**), two other buttons appear above its form:

- **Export this email** saves the open email, including edits you have not saved yet, as `cornerstone-emails-<title> <date>.json`. It doesn't need to send anything to Cornerstone.
- **Import into this email** fills in the open form from a file. If the file holds more than one email, you pick one (the one for the same trigger is chosen first). The script adds the recipients, Cc and availability, sets the other fields, and reloads the form with everything filled in. **It does not save the email**: check the form, then click **Save**. If the email already has recipients, they stay and the file's recipients are added to them.

You can import a file into an email on a different trigger. Anything that trigger doesn't offer, such as a recipient role or reminder timing, is skipped and listed. Files from **Export this email** also work with **Import emails** on the list, and the other way round.

The page has no API, so the script uses the same form posts as the page's own buttons. Some things it can't copy:

- **Named people** in Send To or Cc are picked through a user search popup, and the page shows only their name, not their user ID. The import lists them, so you can add them by hand. Roles such as Student, Session instructors or Session attendees are copied.
- **Availability** is copied by OU ID, so only within the same portal. From another portal, the import lists the OUs for you to set by hand.
- If a trigger's form lacks a field the source had (for example, the reminder timing), that field is skipped and the import lists it.

The export file contains the emails' full text and the names of anyone in Send To or Cc. `.gitignore` keeps `*cornerstone-emails*.json` and `*session-emails*.json` (the name older versions used) out of the repository.

## Learning assignments

The script adds an **Export assignment details** button to two pages of the Learning Assignment Tool (**Admin > Tools > Learning Assignment Tool**):

| Page | What the button exports |
|---|---|
| **Assignment Summary** (View Summary on an assignment) | That assignment. The button is under its title. |
| **Manage Learning Assignments** | Every assignment you tick. A box appears to the left of each title, with **Select all on this page** and **Clear selection** next to the button. Ticks are kept while you search, filter and change page in the same tab. |

The export dialog asks what to include and how to save it:

- **Group criteria** (on each time): read the criteria of each group in the user criteria (see [Group criteria](#group-criteria)). This needs **Groups Redesign** turned on in the portal; the old groups pages can't be read, so turn it off there.
- **HTML document**: readable, one section per assignment with a contents list at the top, and it prints with each assignment on its own page.
  - **One file per assignment, in a zip** (when you export several): saves one zip file instead. It holds the whole document as the preview shows it, each assignment as its own HTML file named `<id> <title>.html`, and the JSON file when that is ticked.
- **JSON file**: every value, for comparing assignments or processing them elsewhere.

The format choice is remembered. When the export finishes, a preview shows the HTML document. Nothing is saved until you click **Save** there; **Close without saving** discards it.

Files are named `learning-assignment <id> <title> <date>` for one assignment and `learning-assignments <count> <date>` for several (`.html`, `.zip` or `.json`).

For each assignment the export records:

- **Summary:** title, description, ID, status (Active, Inactive, Processed…), type, recurrence, created date and by, the number of training items and assigned users, the training progress counts on the day you export, and, from the list page, the source.
- **Removal and re-assignment settings** (dynamic assignments): dynamic removal, remove in-progress training, remove child LOs, dynamic reassignment, re-assign latest version.
- **Setup:** every training item with its type, provider, current version, training hours, price and description, plus the comment.
- **Options:** assignment type, workflow, enforce prerequisites, and the email settings.
- **Schedule:** processing start date, frequency and end date, training start and due dates, and recurrence.
- **Users:** each user criterion (group, organizational unit or user) with its ID, type, parent, owner, status, description and whether subordinates are included, plus assign new occurrence and maintain progress.
- **Group criteria** (unless you turn it off): for each group in the user criteria, the group's own details and dynamic criteria (see [Group criteria](#group-criteria)).
- **Modification history:** every entry.

Learners are not exported, only the counts.

The page has no API for this, and its sections load only when you expand them. So the script opens each Assignment Summary in a hidden frame, clicks each section's expand link, waits for it to load, pages through the training (Setup shows six at a time), and reads what Cornerstone shows. It only reads: it never clicks Copy, Edit or a toggle, and the page you are on stays as it was. An assignment takes a few seconds, longer with many training items. A **Cancel** button stops the export, and you can save the assignments read so far. When you export several from Manage Learning Assignments, a **Skip this assignment** button next to it stops reading the current assignment, including its group criteria, and goes on to the next one. A skipped assignment is listed in the files, marked as skipped, without its details.

Labels and values are taken as Cornerstone shows them, so settings it adds later still appear. If a section doesn't open, the export keeps the rest and notes what is missing. Training descriptions are as long as the page shows them; Cornerstone shortens long ones.

### Group criteria

Groups are kept in a separate part of Cornerstone, the **Manage Groups** and **View Group** pages (addresses starting `/ui/acl-admin-ui/app`). These are the pages of **Groups Redesign**; a portal still on the old groups interface has no such pages, and the export notes under each group that it couldn't be read. For each group in an assignment's user criteria, the export finds the group by its Group ID and reads its page the same way, in a hidden frame:

- **Details:** title, description, status, freeze group processing, Group ID, parent, owner, creator, created date, member count and when it was last processed, and exclude absent members.
- **Dynamic criteria:** each section, and in it each criterion's field, operator and values, joined by AND. A user who matches every criterion in any one section is a member. When a criterion has several values, the page shows only **View N selected**; the script opens that list, reads every value and closes it.

To find a group, the script uses the group app's own search, `core-group-ui-bff/v1/groups` on Cornerstone's API host (for example `us.api.csod.com`), with the sign-in token the group app gets from its page. It reads that token from a hidden Manage Groups page, uses it only for these searches, and never saves it. A group used by several assignments is read once per export. If a group can't be found or read, the export keeps the rest and says so under that group.

On a group's own page (**View Group**), an **Export group criteria** button under the page title exports that group alone, with the same details and criteria, and shows the same preview before saving. It reads the page you are on, so you see each **View N selected** list open and close. Files are named `group <Group ID> <date>`.

- **Manually added and manually excluded members:** each person's name, user ID, user name, manager and status, read from every page of the list. A group built by hand (a cohort, say) is defined by these people, so they are part of the export.

Members who belong through the dynamic criteria are not listed, only the count.

The files name the people who created or changed each assignment, group owners and creators, and any users in the user criteria. `.gitignore` keeps `learning-assignment*.json`, `learning-assignment*.html`, `group *.json` and `group *.html` out of the repository.

## Video MP4 link

On the Video Admin page (**LMS/Video/Admin/VideoAdminAdd.aspx**, where you add or edit a video), the script adds a **Direct video link** box under the player. It shows:

- the file name the video was uploaded as and the name Cornerstone stored it under,
- the **MP4** link and the **HLS stream (.m3u8)** link, each with **Open** and **Copy**,
- when the links expire. They carry a signed token from Cornerstone's video host, so reload the page for fresh links.

It reads the links from the player settings already in the page and sends nothing anywhere. Anyone who has a link can play the video until it expires, so share it with care.

## Support

Report problems or ask questions on the [Issues page](https://github.com/willswordsatwork/cornerstone-userscripts/issues). Do not attach export files or recipes from your portal unless you have checked them: they can name trainings, organizational units and formulas.

This is an independent tool. It is not affiliated with, endorsed by or supported by Cornerstone OnDemand, Inc. Cornerstone is a trademark of its owner.

## License

[MIT](LICENSE). You may use, copy, change and share the scripts, including in your own tools, as long as you keep the copyright and license notice.
