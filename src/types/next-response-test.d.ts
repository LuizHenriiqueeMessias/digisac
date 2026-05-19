import 'next/server'

declare module 'next/server' {
  // Tests mock NextResponse.json with a private `_data` payload.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type MockNextResponseData<Body> = Body | any

  interface NextResponse<Body = unknown> {
    _data: MockNextResponseData<Body>
  }
}
