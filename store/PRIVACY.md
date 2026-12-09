# Privacy policy: Copy Kit for Cornerstone

Effective date: 9 December 2026

Copy Kit ("the extension") is a browser extension that exports, imports and documents Cornerstone administration settings: the settings of Reporting 2.0 reports, and custom emails. This policy explains what data it handles and what it does with it.

## Summary

The extension does not collect, store or send your data to its developer or to anyone else. It works only inside your browser and with the Cornerstone portal you are signed in to.

## Where it runs

The extension runs only on Cornerstone portals, on pages whose addresses match:

- `https://*.csod.com/Analytics/ReportBuilder/*` (Reporting 2.0), for the report features.
- `https://*.csod.com/LMS/*` and `https://*.csod.com/Email/*`, for the email features. On these pages it does nothing unless the page shows Cornerstone's custom email editor.

It does nothing on any other website.

## Data it handles, and how

| Data | How the extension uses it |
|---|---|
| Your Cornerstone session | On Reporting 2.0 pages, the page already holds a session token. The extension sends it only to that same Cornerstone portal, to read and save reports through Cornerstone's Reporting 2.0 API, as the report builder itself does. On email pages, the extension sends the same form requests as the page's own buttons, and your browser includes your Cornerstone sign-in with them as usual. The extension never stores your session or sends it anywhere else. |
| Report definitions and calculated fields | Read from Cornerstone when you export, and saved to a file on your computer. Read from a file you choose when you import, and sent to your Cornerstone portal to create or update a report. |
| Names of trainings, organizational units, users and list values | Looked up from your Cornerstone portal only to write a readable report recipe. By default, recipes leave out people's names. |
| Custom email settings | When you export, the email's title, addresses, type, timing, language, condition, recipients, Cc, availability, subject and message are read from Cornerstone and saved to a file on your computer. This includes the names of any people listed as recipients or in Cc, as Cornerstone shows them. When you import, they are read from a file you choose and entered into your Cornerstone portal's email form. |
| Two display preferences | Whether "Choose items before importing" is on and which recipe detail level you chose. They are kept in your browser's local storage for the Cornerstone site and never leave your computer. |
| An import summary | After an email import, the list of what was added or skipped is kept in your browser's session storage until the page reloads and shows it, then deleted. |

The extension can only see and change what your own Cornerstone account can already see and change.

## What it does not do

- It does not send data to the developer, to analytics services or to any other third party.
- It does not track your browsing or record your activity.
- It does not download or run code from the internet.
- It does not sell or share data, and does not use it for advertising, credit or lending decisions.

## Files you create

Exported settings files, email files and recipes are saved where you choose on your computer. You control who you share them with. Settings files can contain report filters and calculated field formulas; recipes name the trainings and organizational units used in filters; email files contain the full message text and the names of people in recipients or Cc. Check a file before you share it outside your organization.

## Changes to this policy

If the extension ever changes how it handles data, this policy will be updated before the new version is published, and the effective date above will change.

## Contact

Questions about this policy: open an issue at https://github.com/willswordsatwork/cornerstone-userscripts/issues.
