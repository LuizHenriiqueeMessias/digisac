# Deferred Items — Phase 03

## Pre-existing TypeScript Errors (Out of Scope for 03-02)

These errors exist in untracked files created in a prior session but never committed.
They are outside the scope of plan 03-02 and must be fixed in the plan that creates/owns those files.

### 1. src/components/contacts/contact-form.tsx
- **Error:** `Resolver<ContactFormValues>` incompatibility — `default_squad_id` is typed as `string | null` in the schema output but `string | undefined` in useForm defaultValues.
- **Fix:** Change `default_squad_id: contact?.default_squad_id ?? ''` to `default_squad_id: contact?.default_squad_id ?? null` in useForm defaultValues, or adjust contactSchema output type.
- **Owned by:** Plan 03-03 (contact list page)

### 2. src/app/(leader)/contacts/page.tsx
- **Error:** Type mismatch in squad list mapping — `{ id: any; name: any; }[][]` not assignable to `{ id: string; name: string; }[]`
- **Fix:** Review the squad mapping logic in the contacts page.
- **Owned by:** Plan 03-03 (contact list page)
