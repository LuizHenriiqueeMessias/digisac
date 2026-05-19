import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextRequest, NextResponse } from 'next/server'

const MAX_ATTACHMENT_SIZE_MB = 100
const MAX_ATTACHMENT_SIZE = MAX_ATTACHMENT_SIZE_MB * 1024 * 1024

export async function POST(request: NextRequest) {
  // Step 1: Authenticate
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Step 2: Parse multipart/form-data
  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Invalid form data' }, { status: 400 })
  }

  const file = formData.get('file') as File | null
  const conversationId = formData.get('conversationId') as string | null

  // Step 3: Validate inputs
  if (!file) {
    return NextResponse.json({ error: 'Arquivo não fornecido' }, { status: 400 })
  }
  if (!conversationId) {
    return NextResponse.json({ error: 'conversationId não fornecido' }, { status: 400 })
  }
  if (file.size > MAX_ATTACHMENT_SIZE) {
    return NextResponse.json({ error: 'Arquivo muito grande. Tamanho maximo: 100MB' }, { status: 400 })
  }
  if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
    return NextResponse.json({ error: 'Tipo de arquivo não suportado. Apenas imagens e vídeos são aceitos.' }, { status: 400 })
  }

  // Step 4: Build storage path
  const ext = file.type.split('/')[1].split(';')[0]
  const storagePath = `outbound/${conversationId}/${crypto.randomUUID()}.${ext}`

  // Step 5: Convert to ArrayBuffer for upload
  const arrayBuffer = await file.arrayBuffer()

  // Step 6: Upload to Supabase Storage bucket 'media' using service_role (no RLS on storage)
  const adminClient = createAdminClient()
  const { error: uploadError } = await adminClient.storage
    .from('media')
    .upload(storagePath, arrayBuffer, { contentType: file.type, upsert: false })

  if (uploadError) {
    return NextResponse.json({ error: 'Falha ao fazer upload do arquivo', detail: uploadError.message }, { status: 500 })
  }

  // Step 7: Get public URL and return result
  const { data } = adminClient.storage.from('media').getPublicUrl(storagePath)
  const mediaType = file.type.startsWith('image/') ? 'image' : 'video'

  return NextResponse.json({ url: data.publicUrl, mediaType }, { status: 201 })
}
