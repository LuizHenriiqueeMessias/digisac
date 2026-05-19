type GroupCatalogRow = {
  id: string
  name: string | null
  phone: string
  default_squad_id: string | null
  avatar_url: string | null
  support_account_id?: string | null
}

type GroupCatalogClient = {
  from: (table: 'contacts') => {
    select: (columns: string) => {
      or: (filters: string) => GroupCatalogQuery
    }
  }
}

type GroupCatalogQuery = {
  eq: (column: string, value: string) => GroupCatalogQuery
  order: (column: string, options?: { ascending?: boolean }) => {
    range: (from: number, to: number) => PromiseLike<{
      data: GroupCatalogRow[] | null
      error: { message?: string } | null
    }>
  }
}

const GROUP_PAGE_SIZE = 500
const GROUP_CONTACT_SELECT = 'id, name, phone, default_squad_id, avatar_url, support_account_id'
const GROUP_CONTACT_FILTER = 'phone.like.%-group,phone.like.%@g.us'

export type { GroupCatalogRow }

export async function fetchAllGroupContacts(
  supabase: GroupCatalogClient,
  pageSize = GROUP_PAGE_SIZE,
  supportAccountId?: string | null
): Promise<GroupCatalogRow[]> {
  const groups: GroupCatalogRow[] = []
  let from = 0

  while (true) {
    const to = from + pageSize - 1
    let query = supabase
      .from('contacts')
      .select(GROUP_CONTACT_SELECT)
      .or(GROUP_CONTACT_FILTER)

    if (supportAccountId) {
      query = query.eq('support_account_id', supportAccountId)
    }

    const { data, error } = await query
      .order('phone', { ascending: true })
      .range(from, to)

    if (error) {
      throw error
    }

    const batch = data ?? []
    groups.push(...batch)

    if (batch.length < pageSize) {
      return groups
    }

    from += pageSize
  }
}
