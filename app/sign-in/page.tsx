import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

import { auth } from '@/auth'
import { AuthScreen } from '@/components/shop/auth-screen'

export const metadata = { title: 'Sign in' }

export default async function SignInPage() {
  const cookieStore = cookies()
  let session = null
  try {
    session = await auth({ cookieStore })
  } catch {
    // The database may be starting up: show the form, which explains any sign-in error.
  }
  // redirect to home if user is already logged in
  if (session?.user) {
    redirect('/')
  }
  return <AuthScreen mode="sign-in" />
}
