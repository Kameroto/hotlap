# Business settings

Migration `20261213170000_business_settings` adds the `business_settings` table and inserts its single row. The database fixes the row ID at 1. The migration carries over HotLap’s brand name and existing storefront description. Contact details, legal identity, hours and social profiles start unset.

The API runtime role can read the columns used by the endpoints and update only content and revision columns. The migration owner controls insertion and deletion. The worker and audit-export roles have no access to settings. Audit export continues to read business changes through `admin_audit`.

Migration `20261213180000_weekly_business_schedule` adds nullable JSONB `weeklySchedule`. Existing operating-hours text and timezone values are preserved. Apply the matching runtime grants for column-level SELECT and UPDATE on `weeklySchedule` before starting the updated API. Worker and audit-export permissions are unchanged.
