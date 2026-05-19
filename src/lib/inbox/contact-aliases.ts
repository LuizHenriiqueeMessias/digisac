import { createAdminClient } from '@/lib/supabase/admin'
import type { ConversationWithContact } from '@/types/inbox'

const CONTACT_ALIAS_BUCKET = 'contact-aliases'
const CONTACT_ALIAS_FILE = 'aliases.json'
const CONTACT_ALIAS_CACHE_TTL_MS = 60 * 1000

type AdminClient = ReturnType<typeof createAdminClient>
type ContactAliasMap = Record<string, string>

const aliasCache = new Map<string, { data: ContactAliasMap; ts: number }>()
let ensureAliasBucketPromise: Promise<void> | null = null

function isStorageNotFoundError(error: unknown): boolean {
  const message =
    typeof error === 'object' && error && 'message' in error ? String(error.message) : ''

  return /not\s*found|does not exist|404/i.test(message)
}

function sanitizeAliasValue(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function sanitizeAliasMap(value: unknown): ContactAliasMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .map(([contactId, alias]) => [contactId, typeof alias === 'string' ? sanitizeAliasValue(alias) : ''] as const)
    .filter(([contactId, alias]) => contactId.length > 0 && alias.length > 0)

  return Object.fromEntries(entries)
}

function getAliasStoragePath(userId: string): string {
  return `${userId}/${CONTACT_ALIAS_FILE}`
}

async function ensureContactAliasBucket(admin: AdminClient): Promise<void> {
  if (ensureAliasBucketPromise) {
    return ensureAliasBucketPromise
  }

  ensureAliasBucketPromise = (async () => {
    const storage = admin.storage as unknown as {
      listBuckets: () => Promise<{ data?: Array<{ id?: string; name?: string }> | null; error?: { message?: string } | null }>
      createBucket: (
        id: string,
        options: { public: boolean; fileSizeLimit: string; allowedMimeTypes: string[] }
      ) => Promise<{ error?: { message?: string } | null }>
    }

    const { data: buckets, error: listError } = await storage.listBuckets()
    if (listError) {
      throw listError
    }

    const bucketExists = (buckets ?? []).some(
      (bucket) => bucket.id === CONTACT_ALIAS_BUCKET || bucket.name === CONTACT_ALIAS_BUCKET
    )

    if (bucketExists) {
      return
    }

    const { error: createError } = await storage.createBucket(CONTACT_ALIAS_BUCKET, {
      public: false,
      fileSizeLimit: '1MB',
      allowedMimeTypes: ['application/json'],
    })

    if (createError && !/already exists/i.test(createError.message ?? '')) {
      throw createError
    }
  })().catch((error) => {
    ensureAliasBucketPromise = null
    throw error
  })

  return ensureAliasBucketPromise
}

export async function readContactAliasMap(
  admin: AdminClient,
  userId: string
): Promise<ContactAliasMap> {
  const cached = aliasCache.get(userId)
  if (cached && Date.now() - cached.ts < CONTACT_ALIAS_CACHE_TTL_MS) {
    return cached.data
  }

  await ensureContactAliasBucket(admin)

  const { data, error } = await admin.storage
    .from(CONTACT_ALIAS_BUCKET)
    .download(getAliasStoragePath(userId))

  if (error) {
    if (isStorageNotFoundError(error)) {
      aliasCache.set(userId, { data: {}, ts: Date.now() })
      return {}
    }

    throw error
  }

  const parsed = sanitizeAliasMap(JSON.parse(await data.text()))
  aliasCache.set(userId, { data: parsed, ts: Date.now() })
  return parsed
}

export async function getContactAliasForUser(
  admin: AdminClient,
  userId: string,
  contactId: string | null | undefined
): Promise<string | null> {
  if (!contactId) {
    return null
  }

  const aliases = await readContactAliasMap(admin, userId)
  return aliases[contactId] ?? null
}

export async function writeContactAliasForUser(
  admin: AdminClient,
  userId: string,
  contactId: string,
  aliasName: string | null | undefined
): Promise<string | null> {
  const aliases = await readContactAliasMap(admin, userId)
  const nextAliases = { ...aliases }
  const normalizedAlias = sanitizeAliasValue(aliasName ?? '')

  if (normalizedAlias) {
    nextAliases[contactId] = normalizedAlias
  } else {
    delete nextAliases[contactId]
  }

  await ensureContactAliasBucket(admin)

  const storagePath = getAliasStoragePath(userId)

  if (Object.keys(nextAliases).length === 0) {
    await admin.storage.from(CONTACT_ALIAS_BUCKET).remove([storagePath])
    aliasCache.set(userId, { data: {}, ts: Date.now() })
    return null
  }

  const fileBody = new Blob([JSON.stringify(nextAliases, null, 2)], {
    type: 'application/json',
  })

  const { error } = await admin.storage
    .from(CONTACT_ALIAS_BUCKET)
    .upload(storagePath, fileBody, {
      contentType: 'application/json',
      upsert: true,
    })

  if (error) {
    throw error
  }

  aliasCache.set(userId, { data: nextAliases, ts: Date.now() })
  return normalizedAlias || null
}

export function applyContactAliasesToConversation(
  conversation: ConversationWithContact,
  aliases: ContactAliasMap
): ConversationWithContact {
  const contactId = conversation.contact?.id
  const alias = contactId ? aliases[contactId] : null

  if (!alias || !conversation.contact) {
    return conversation
  }

  return {
    ...conversation,
    contact: {
      ...conversation.contact,
      name: alias,
    },
  }
}

export function applyContactAliasesToConversations(
  conversations: ConversationWithContact[],
  aliases: ContactAliasMap
): ConversationWithContact[] {
  return conversations.map((conversation) => applyContactAliasesToConversation(conversation, aliases))
}
