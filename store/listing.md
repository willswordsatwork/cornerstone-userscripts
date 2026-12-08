# Chrome Web Store submission: Report Settings Toolkit

Everything the Chrome Web Store Developer Dashboard asks for, in the order of its tabs. Copy each field into the dashboard as it is. Text inside code blocks is ready to paste; the store shows descriptions as plain text, so they use no Markdown.

## Before you submit

- [ ] **Approval.** The listing is published under a developer account and names a publisher. Check with your manager (and, if needed, Legal or IT) that you may publish it, and under whose name.
- [ ] **Developer account.** Register at https://chrome.google.com/webstore/devconsole. It costs a one-time US$5 fee and needs 2-step verification on the Google account. Pay the fee yourself in the dashboard.
- [ ] **Trader status.** The dashboard asks whether you publish as a trader (a business) under EU law. A free tool shared by an employee is usually "non-trader", but follow your company's guidance.
- [x] **Privacy policy URL.** Hosted on GitHub: https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md (the contact line points to the Issues page).
- [x] **Support contact.** The GitHub Issues page: https://github.com/willswordsatwork/cornerstone-userscripts/issues

## Package

Upload `dist/csod-report-settings-extension-1.6.1.zip`. Build it again with `package-extension.ps1` whenever a script changes, and raise `"version"` in manifest.json first. The store rejects an upload whose version is not higher than the last one.

## Store listing tab

### Title

Taken from manifest.json:

```
Report Settings Toolkit for Cornerstone Reporting 2.0
```

### Summary

Taken from manifest.json (124 of 132 characters):

```
Export, import and document Cornerstone Reporting 2.0 report settings. Copy reports between portals and share build recipes.
```

### Description

```
Report Settings Toolkit adds three buttons to the Cornerstone Reporting 2.0 report designer and viewer. Use them to back up a report, copy it to another portal, or explain how it is built.

EXPORT SETTINGS
Saves a report's complete saved definition as a JSON file: columns and their titles, filters and exception filters (with AND/OR groups, operators and default values), sorting, summary, chart, report options, sharing, delivery schedule, and your viewer and snapshot preferences. The file also holds the name and formula of every calculated field the report uses.

IMPORT SETTINGS
Reads an export file and creates a new report in My Reports, or replaces the settings of the report open in the designer.
- Calculated fields are matched by name in the receiving portal. A field that exists under another ID is switched to that ID.
- Missing calculated fields can be created from the formulas in the file, in the right order, before the report is saved.
- A warning appears when a formula contains the source portal's web address.
- Choose items before importing: tick exactly which columns, filters, sorts, summary rows, chart and options to bring across. Nothing is saved until you click Import.
- Sharing, the delivery schedule and viewer preferences are optional.

EXPORT RECIPE
Writes instructions another administrator can follow to build the report by hand, with no extension needed. Use it to post how a report is set up in a community forum, or to document your reports.
- Step-by-step instructions, or a settings-only summary for experienced administrators.
- Calculated field formulas are shown with field names, the way the formula editor accepts them.
- Filter values are shown by name (for example "Active" rather than "1").
- People's names are left out by default.
- Copy with formatting into a forum post, email or Word document, or download as HTML, Markdown or plain text.

PRIVACY
The extension runs only on Cornerstone Reporting 2.0 pages (https://*.csod.com/Analytics/ReportBuilder/). It uses your existing Cornerstone session to call the same Reporting 2.0 API the report builder uses, so it can only see and change what you can already see and change. Files are saved to your own computer. Nothing is sent to the developer or to anyone else, and there is no analytics or tracking.

REQUIREMENTS
- A Cornerstone portal with Reporting 2.0, and permission to create reports.
- Chrome 111 or later.

LIMITS
- Export reads the last saved version of a report. Save your changes first.
- Between portals, custom fields and the people, organizational units and trainings named in filters and shares may not exist. The import warns about this; only calculated fields are matched and created.
- Conditional column colors are not copied.

Report Settings Toolkit is an independent tool. It is not affiliated with, endorsed by or supported by Cornerstone OnDemand, Inc. Cornerstone is a trademark of its owner.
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
| Small promo tile | `promo-small-440x280.png` | 440 × 280 |
| Marquee promo tile (optional) | `promo-marquee-1400x560.png` | 1400 × 560 |

The screenshots show the extension's real dialogs on a fictional report ("Compliance Training Status" from "yourportal.csod.com") over a placeholder page, so they hold no real people, reports or company data. Leave the global promo video field empty.

### Additional fields

- **Official URL:** leave as "None" unless you verify a website in Google Search Console.
- **Homepage URL:** https://github.com/willswordsatwork/cornerstone-userscripts
- **Support URL:** https://github.com/willswordsatwork/cornerstone-userscripts/issues
- **Mature content:** No.

## Privacy practices tab

### Single purpose

```
Back up, copy and document the settings of Cornerstone Reporting 2.0 reports: export a report's settings to a file, import them into a new or existing report, and write readable instructions for rebuilding a report.
```

### Permission justification

The extension asks for no API permissions. Its only access is the content script's host match, which the dashboard lists as a host permission.

**Host permission (`https://*.csod.com/Analytics/ReportBuilder/*`):**

```
The extension adds its buttons to Cornerstone Reporting 2.0 pages and nowhere else. Cornerstone gives each customer a portal on its own subdomain of csod.com, so the match uses a wildcard subdomain, limited to the Reporting 2.0 path. The scripts run in the page so they can use the signed-in user's own Reporting 2.0 session to read and save report definitions through Cornerstone's API, exactly as the report builder does.
```

### Remote code

Select **No, I am not using remote code**. Justification, if asked:

```
All JavaScript is included in the package. The extension calls Cornerstone's Reporting 2.0 API for data (report definitions and lookup lists) but never downloads or runs code.
```

### Data usage

The dashboard asks which kinds of user data the extension collects. The extension sends nothing to the developer, but it does handle two kinds of data on the user's behalf. Declaring them is the safer choice under the store's User Data policy:

- [x] **Authentication information.** It uses the Cornerstone session token that the page already holds, only for requests to that same Cornerstone portal.
- [x] **Website content.** It reads report definitions and lookup lists from Cornerstone, and saves them to files on the user's computer.
- [ ] Every other category (personally identifiable information, health, financial, personal communications, location, web history, user activity): not collected.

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
The extension only works on a Cornerstone OnDemand portal with Reporting 2.0, which needs a customer login, so we cannot provide test credentials. To check the code: the package holds two plain, unminified scripts and the manifest. Both scripts run only on https://*.csod.com/Analytics/ReportBuilder/*, add three buttons (Export settings, Export recipe, Import settings) and call Cornerstone's own Reporting 2.0 API with the page's existing session. No data leaves the user's browser except requests to that Cornerstone portal. The screenshots show each dialog.
```

## After you submit

- Review usually takes from a few days to a few weeks. The dashboard emails you when it is approved or rejected.
- **To update:** raise `"version"` in manifest.json, run `package-extension.ps1`, and upload the new zip on the **Package** tab.
- People who installed the unpacked version should remove it once they install from the store. Otherwise every button appears twice.
