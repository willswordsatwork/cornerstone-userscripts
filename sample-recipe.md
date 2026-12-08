# Report recipe: Compliance Training Status

How to build this Cornerstone Reporting 2.0 report by hand. Written from Reporting 2.0 version 26.3.1. Exported 2026-12-08.

**Description:** Open compliance training by employee, with days past due.

## Before you start

- Data source: **Transcript**. You do not choose it: Reporting 2.0 sets it from the fields you add. If more than one data source fits, it asks you to pick one the first time you save. Pick this one.
- The report has 13 columns, 6 filters and 3 calculated fields.
- It uses 1 custom field. Each portal has its own custom fields, so check that yours has a field that holds the same information (see "Custom fields" below).
- Create the calculated fields first (step 1), so they are in the field list when you build the report.
- Field names below are given as `Section > Field`, the way the field list in the report designer groups them.

### Custom fields

These are custom fields in the source portal. If your portal does not have an equivalent, a system administrator can create one in the custom field administration page for that area (for example User or Training custom fields), with the same type. Then use your field wherever the recipe names this one.

- **User > Business Unit** (group: Employee Details), type: Text

## Step 1: Create the calculated fields

In Reporting 2.0, open the report designer, choose **Calculated Fields** in the field list, and add a new field for each one below, in this order. Type or paste the formula, then click **Validate** before you save. If a field with the same name and formula already exists in your portal, use it instead.

### 1. Completed Date or Today

- **Name:** Completed Date or Today
- **Description:** The completed date, or today for open training.
- **Output format:** Date/time
- **Show in the user's time zone:** Yes
- **Publish globally (public):** Yes

Formula:

```
IFNULL([Transcript].[Transcript Completed Date], TODAY())
```

### 2. Days Past Due

- **Name:** Days Past Due
- **Description:** Days from the due date to completion (or today).
- **Output format:** Number
- **Decimal points:** 0
- **Publish globally (public):** Yes

Formula:

```
DATEDIFF(day, [Transcript].[Transcript Due Date], [Calculated Fields].[Completed Date or Today])
```

### 3. Training Link

- **Name:** Training Link
- **Description:** Opens the training details page.
- **Output format:** Text
- **Publish globally (public):** Yes

Formula:

```
CONCAT("https://yourportal.csod.com/DeepLink/ProcessRedirect.aspx?module=lodetails&lo=", [Training].[Training Object ID])
```

This formula contains a web address. Change it to your own portal's address.

## Step 2: Create the report

In Reporting 2.0, click **Create Report**. You set the title and description when you save it, in the "Save the report" step.

## Step 3: Add the columns

Add these fields in this order. Where a column title is given, rename the column to it.

| # | Field | Column title | Aggregation |
| --- | --- | --- | --- |
| 1 | User > User ID |  |  |
| 2 | User > User Full Name | Employee |  |
| 3 | User > Business Unit (custom field) |  |  |
| 4 | Training > Training Title |  |  |
| 5 | Training > Training Type |  |  |
| 6 | Transcript > Transcript Status | Status |  |
| 7 | Transcript > Transcript Registration Date |  |  |
| 8 | Transcript > Transcript Due Date |  |  |
| 9 | Transcript > Transcript Completed Date |  |  |
| 10 | Transcript > Curriculum (Transcript) > Curriculum Title (Transcript) |  |  |
| 11 | Calculated Fields > Completed Date or Today |  |  |
| 12 | Calculated Fields > Days Past Due |  |  |
| 13 | Calculated Fields > Training Link |  |  |

## Step 4: Add the filters

Add the filters in this order, with the AND/OR and parentheses shown. Values are the filter's default values.

### Filters

1. **Training > Training Type** is one of: Online Class; Curriculum
2. **AND** ( **Transcript > Transcript Status** is one of: Registered; In Progress
3. **OR** **Transcript > Transcript Due Date** is in the last: 90 days ) (required)
4. **AND** **User > User Status** is one of: Active (people who run the report cannot change it)
5. **AND** **Training > Training Title** is one of: (no default value; chosen when the report is run)
6. **AND** **User > Manager** is one of: 1 person (names left out)

Logic: `1 AND (2 OR 3) AND 4 AND 5 AND 6`

## Step 5: Set sorting, summary and chart

### Sorting

1. Calculated Fields > Days Past Due, descending

### Chart

- **Type:** Column
- **Title:** Open training by status
- **Measure:** Count unique of User > User ID
- **Dimension:** Transcript > Transcript Status
- **Labels:** Yes, **legend:** No

## Step 6: Set the report options

| Option | Setting |
| --- | --- |
| Show distinct rows only | Yes |
| Show the section name as a prefix in column headers | No |
| Show the report header | Yes |
| Show the filter criteria | Yes |
| Run the report automatically when it is opened | No |
| Show summary rows only | No |
| Merge summary cells | Yes |
| Show the grand summary | Yes |
| Apply the report owner's constraints | No |
| Publish to dashboards | No |

## Step 7: Save the report

1. Save the report with the title **Compliance Training Status**.
2. Add the description given at the top of this recipe.
3. If Reporting 2.0 asks which data source to use, choose **Transcript**. It asks only when more than one data source fits the fields you added.

## Step 8: Viewer and Excel snapshot settings (optional)

These are the exporting user's own settings in the report viewer, not part of the report. Set them if you want the same view.

| Setting | Value |
| --- | --- |
| Viewer: show filters | Yes |
| Viewer: show chart | Yes |
| Snapshot: notify me when it is ready | Yes |
| Snapshot: row limit | 100,000 |

## Step 9: Sharing and delivery (optional)

- The source report is shared with 1 organizational unit. Share yours with the people who need it in your portal.
- Delivery: weekly at 07:00 on Monday (schedule `0 7 ? * MON`) (Central Standard Time), as Excel, to 2 recipients.

Generated by the Cornerstone Reporting 2.0 report settings export userscript. After you build the report, run it and compare the results with the source.
