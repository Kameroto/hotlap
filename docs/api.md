# Business settings API

`GET /api/v1/business-settings` returns `{ settings }` with the public business identity, description, address, GSTIN, contact channels, social profiles, hours and timezone. Unconfigured fields are `null`. This response excludes database identifiers, timestamps and revision metadata.

`GET /api/v1/admin/business-settings` also returns `revision` and `updatedAt`. `PUT /api/v1/admin/business-settings` replaces the editable values. Send the public fields and the current integer `revision`. Use `null` to clear optional values. Validation errors include field names, and stale writes return `409 BUSINESS_SETTINGS_STALE`. Reload the record before submitting again.

Both admin endpoints require an active ADMIN session and recent passkey verification. The update also requires the configured storefront `Origin` and rejects cross-site browser requests. The revision check, write and success audit commit together. Audit records contain the acting account, action, settings identifier, outcome and request ID. They omit field values.

Phone values use international `+` format. The editor accepts HTTPS profile links on Instagram, Facebook, YouTube and X/Twitter. Published hours require an IANA timezone.

Admin GET also returns a `timezones` list with IANA IDs and labels showing the offset at the time of the request. The API normalizes supported aliases to primary identifiers. `weeklySchedule` is either `null` or an object with all seven lowercase weekday keys. Each value is `null` for a closed day or an object with `opensAt` and `closesAt` in 24-hour `HH:MM`. Closing time must be later on the same day, and a weekly schedule requires a timezone. Omitting the schedule on PUT keeps the current value. Sending `null` clears it. The storefront uses saved legacy text whenever no weekly schedule is present.
