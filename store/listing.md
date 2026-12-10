# Chrome Web Store submission: Copy Kit for Cornerstone

Everything the Chrome Web Store Developer Dashboard asks for, in the order of its tabs. Copy each field into the dashboard as it is. Text inside code blocks is ready to paste; the store shows descriptions as plain text, so they use no Markdown.

The extension does four things with one purpose, helping Cornerstone administrators copy and document what they manage:

- **Reports:** export, import and document Reporting 2.0 report settings.
- **Custom emails:** export and import the custom emails of ILT sessions, curricula, materials, online training and admin emails.
- **Learning assignments:** export the full configuration of Learning Assignment Tool assignments, one or many, with the criteria of the groups they use, as a readable document or JSON. Export a single group's criteria from its page.
- **Video links:** show the direct MP4 link of an uploaded video on the Video Admin page.

A settings page (the toolbar icon, or Extension options) switches each tool on or off.

## Before you submit

- [ ] **Approval.** The listing is published under a developer account and names a publisher. Check with your manager (and, if needed, Legal or IT) that you may publish it, and under whose name.
- [ ] **Developer account.** Register at https://chrome.google.com/webstore/devconsole. It costs a one-time US$5 fee and needs 2-step verification on the Google account. Pay the fee yourself in the dashboard.
- [ ] **Trader status.** The dashboard asks whether you publish as a trader (a business) under EU law. A free tool shared by an employee is usually "non-trader", but follow your company's guidance.
- [x] **Privacy policy URL.** Hosted on GitHub: https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md (the contact line points to the Issues page). Push the updated policy before you submit.
- [x] **Support contact.** The GitHub Issues page: https://github.com/willswordsatwork/cornerstone-userscripts/issues
- [x] **Promo tiles.** The small and marquee tiles in [images/](images/) show the name "Copy Kit for Cornerstone".
- [x] **Screenshots.** Five, covering reports and emails, plus one that shows where the buttons appear. The store takes at most five, so learning assignments have no screenshot of their own; the description covers them.

## Package

Upload the zip that `package-extension.ps1` builds, `dist/csod-report-settings-extension-<version>.zip` (the version is in manifest.json). Build it again whenever a script changes, and raise `"version"` in manifest.json first. The store rejects an upload whose version is not higher than the last one.

## Store listing tab

### Title

Taken from manifest.json (24 of 75 characters):

```
Copy Kit for Cornerstone
```

### Summary

Taken from manifest.json (129 of 132 characters):

```
Export, import and document Cornerstone Reporting 2.0 reports, custom emails and learning assignments. Copy them between portals.
```

### Description

```
Copy Kit moves Cornerstone administration settings through files: Reporting 2.0 reports, the custom emails of sessions, curricula, courses and Email Administration, and the configuration of learning assignments. Use it to back up settings, copy them to another item or portal, explain how a report is built, or document your learning assignments.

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
On an Assignment Summary, exports that assignment. On Manage Learning Assignments, tick the assignments you want (ticks are kept as you search and page) and export them all at once. For each one it records the title, ID, status, type, dates, counts, removal and re-assignment settings, every training item (type, provider, version, hours, price), options and email settings, the schedule and recurrence, the user criteria, and the modification history. For each group in the user criteria, it also records the group's details and dynamic criteria, with every value of each criterion.
- Save a readable HTML document that prints one assignment per page, a JSON file, or both.
- It only reads: it opens each assignment in the background and expands its sections, the way you would. It never copies, edits or saves an assignment.
- Learners are not exported, only the counts.

Export group criteria
On a group's View Group page, exports that group: its details and its dynamic criteria, section by section, with every value (the script opens each "View N selected" list to read it), and the people added or excluded by hand. Members who belong through the criteria are not listed, only the count.

VIDEO LINKS (Video Admin)

On the Video Admin page, a "Direct video link" box under the player shows the video's MP4 and HLS links, with Open and Copy, the names it was uploaded and stored under, and when the links expire.

SETTINGS

Click the Copy Kit icon in the toolbar (or open Extension options) to switch each tool on or off. A tool that is off is not loaded at all.

PRIVACY
The extension runs only on Cornerstone portals (csod.com), and only on Reporting 2.0 pages, on LMS and Email Administration pages that show the email editor, on Learning Assignment Tool pages, on group pages and on the Video Admin page. It works with your existing Cornerstone session, through the same Reporting 2.0 API and the same page requests Cornerstone's own buttons use, so it can only see and change what you can already see and change. Files are saved to your own computer. Nothing is sent to the developer or to anyone else, and there is no analytics or tracking.

REQUIREMENTS
- A Cornerstone portal. Reports need Reporting 2.0 and permission to create reports; emails need permission to edit the item's emails; assignments need access to the Learning Assignment Tool.
- Chrome 111 or later.

LIMITS
- Report export reads the last saved version of a report. Save your changes first.
- Between portals, custom fields and the people, organizational units and trainings named in report filters and shares may not exist. The import warns about this; only calculated fields are matched and created.
- Conditional column colors are not copied.
- Named people in an email's recipients or Cc are listed for you to add by hand, because Cornerstone shows their names but not their IDs. Roles such as Student or Session instructors are copied.
- Email availability (organizational units) is copied only within the same portal.

Copy Kit is an independent tool. It is not affiliated with, endorsed by or supported by Cornerstone OnDemand, Inc. Cornerstone is a trademark of its owner.
```

### Category

**Productivity → Workflow & Planning**. If that is not offered, use **Productivity → Tools**.

### Language

English (United States).

### Graphic assets

All are in [images/](images/):

| Dashboard field | File | Size |
|---|---|---|
| Store icon | `store-icon-128.png` | 128 × 128, artwork in the middle 96 × 96 |
| Screenshot 1 | `screenshot-1-recipe.png` | 1280 × 800 |
| Screenshot 2 | `screenshot-2-import.png` | 1280 × 800 |
| Screenshot 3 | `screenshot-3-choose-items.png` | 1280 × 800 |
| Screenshot 4 | `screenshot-4-emails.png` | 1280 × 800 |
| Screenshot 5 | `screenshot-5-where.png` | 1280 × 800 |
| Small promo tile | `promo-small-440x280.png` | 440 × 280 |
| Marquee promo tile (optional) | `promo-marquee-1400x560.png` | 1400 × 560 |

The screenshots show the extension's real dialogs and buttons on fictional data over placeholder pages: a report called "Compliance Training Status" and a session called "Forklift Safety Refresher", both from "yourportal.csod.com". They hold no real people, reports or company data.

- Screenshots 1 to 3 show the report features, and screenshot 4 the email import.
- Screenshot 5, "Where to find the buttons", shows the three places the buttons appear (bottom left in Reporting 2.0, above the email options on an email list, above the form on an open email), each outlined in yellow. The store shows screenshots in upload order. Upload it first if you would rather new users see it before anything else.
- The store takes at most five screenshots, so this set is complete. Leave the global promo video field empty.

### Additional fields

- **Official URL:** leave as "None" unless you verify a website in Google Search Console.
- **Homepage URL:** https://github.com/willswordsatwork/cornerstone-userscripts
- **Support URL:** https://github.com/willswordsatwork/cornerstone-userscripts/issues
- **Mature content:** No.

## Privacy practices tab

### Single purpose

```
Copy and document Cornerstone administration settings through files: export the settings of Reporting 2.0 reports and of custom emails to a file, import them into another report, learning object or admin email, write readable instructions for rebuilding a report, export the configuration of learning assignments and groups to a readable document, and show the direct file link of an uploaded video.
```

### Permission justification

**storage:**

```
Keeps the user's choice of which tools are switched on (chrome.storage.sync). Nothing else is stored there.
```

**scripting:**

```
Registers the content scripts the user has switched on, and unregisters the ones switched off, so a tool that is off is not loaded at all. Only the scripts in the package are registered, and only on the host permissions below.
```

**Host permissions (`https://*.csod.com/Analytics/ReportBuilder/*`, `https://*.csod.com/LMS/*`, `https://*.csod.com/Email/*`, `https://*.csod.com/phnx/driver.aspx*`, `https://*.csod.com/ui/acl-admin-ui/*`):**

```
Cornerstone gives each customer a portal on its own subdomain of csod.com, so every match uses a wildcard subdomain, limited to five paths. Analytics/ReportBuilder is Reporting 2.0, where the report buttons appear. LMS and Email are where Cornerstone edits custom emails: the same email editor appears on many pages under those paths (ILT sessions, curricula, materials, the training editor, Email Administration), so the email script is matched to those paths and does nothing on a page unless the email editor is on it. phnx/driver.aspx is the page that shows the Learning Assignment Tool; the assignment script does nothing there unless the page is Manage Learning Assignments or an Assignment Summary. ui/acl-admin-ui is Cornerstone's group pages: the same script adds an Export group criteria button on View Group and does nothing on other group pages. The video link script runs only on LMS/Video/Admin/VideoAdminAdd.aspx, within the LMS path. The scripts run in the page so they can use the signed-in user's own session: the report script calls Cornerstone's Reporting 2.0 API, the email script sends the same form requests as the page's own buttons, and the assignment script opens Assignment Summary pages and the pages of the groups they use in a hidden frame and reads them. To find a group by its Group ID it calls the group pages' own search on Cornerstone's API host for the portal (for example us.api.csod.com) with the session token those pages hold.
```

### Remote code

Select **No, I am not using remote code**. Justification, if asked:

```
All JavaScript is included in the package. The extension requests data from the user's own Cornerstone portal (report definitions, lookup lists, email forms, Learning Assignment Tool pages, group pages and group searches) but never downloads or runs code.
```

### Data usage

The dashboard asks which kinds of user data the extension collects. The extension sends nothing to the developer, but it does handle these kinds of data on the user's behalf. Declaring them is the safer choice under the store's User Data policy:

- [x] **Personally identifiable information.** Email exports include the names of people in an email's recipients or Cc, as Cornerstone shows them. Assignment exports include the names of the people who created and changed an assignment, group owners and creators, and any users named in its user criteria or its groups' criteria (with the username and manager Cornerstone shows), and the people manually added to or excluded from a group (name, user ID, user name, manager, status). They are saved only to the user's own file. Learners assigned the training and members who belong to a group through its criteria are not exported.
- [x] **Authentication information.** It uses the Cornerstone session the page already holds (the Reporting 2.0 token, and the portal's sign-in cookie for email pages), only for requests to that same Cornerstone portal.
- [x] **Website content.** It reads report definitions, lookup lists, email settings, learning assignment settings and group criteria from Cornerstone, and saves them to files on the user's computer. On the Video Admin page it shows the video file links already in the page.
- [ ] Every other category (health, financial, personal communications, location, web history, user activity): not collected.

Tick all three certifications:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md

## Distribution tab

- **Payments:** Free of charge.
- **Visibility:** **Unlisted** is a good first choice. Only people with the link can find and install it, and you can make it Public later. Use **Public** if you want other Cornerstone customers to find it in search. **Private** (trusted testers or a Google Workspace domain) only works if your organization manages Chrome through Google Workspace.
- **Regions:** All regions.

## Test instructions (optional field for reviewers)

```
The extension only works on a Cornerstone OnDemand portal, which needs a customer login, so we cannot provide test credentials. To check the code: the package holds five plain, unminified scripts, the manifest, background.js (which registers the scripts the user has switched on) and a settings page (settings.html, settings.js, settings.css) that stores the on/off choices with chrome.storage.sync.
- csod-report-settings-export.user.js and csod-report-settings-import.user.js run only on https://*.csod.com/Analytics/ReportBuilder/*, add three buttons (Export settings, Export recipe, Import settings) and call Cornerstone's own Reporting 2.0 API with the page's existing session.
- csod-custom-emails.user.js runs on https://*.csod.com/LMS/* and https://*.csod.com/Email/*, returns at once unless the page contains Cornerstone's email editor, and then adds Export and Import buttons. It reads and fills the page's email form by sending the same form posts as the page's own buttons to the same address.
- csod-learning-assignments.user.js runs on https://*.csod.com/phnx/driver.aspx* and https://*.csod.com/ui/acl-admin-ui/*, returns at once unless the page is Manage Learning Assignments, an Assignment Summary or View Group, and then adds an Export assignment details (or Export group criteria) button. It opens Assignment Summary and View Group pages from the same portal in a hidden frame, clicks their expand links and "View N selected" lists, reads the text, and saves a file. To find each group by Group ID it sends one search per group to Cornerstone's own group API (core-group-ui-bff on the portal's api.csod.com host) with the token the group pages hold. It never submits anything.
- csod-mp4-video-link.user.js runs only on https://*.csod.com/LMS/Video/Admin/VideoAdminAdd.aspx* and shows the video's MP4 and HLS links, read from the player settings in the page, with Open and Copy links. It sends no requests.
No data leaves the user's browser except requests to that Cornerstone portal and its Cornerstone API host. The screenshots show the dialogs.
```

## After you submit

- Review usually takes from a few days to a few weeks. The dashboard emails you when it is approved or rejected.
- **To update:** raise `"version"` in manifest.json, run `package-extension.ps1`, and upload the new zip on the **Package** tab.
- People who installed the unpacked version, or the userscripts, should remove them once they install from the store. Otherwise every button appears twice.
