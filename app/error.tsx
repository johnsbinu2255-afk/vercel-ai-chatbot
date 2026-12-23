'use client'

// Shown instead of a bare "Application error" when a page fails on the server,
// for example while the database is starting up.
export default function ErrorPage() {
  return (
    <div className="gate">
      <div className="box">
        <h1>Just a moment</h1>
        <p>The shop couldn&apos;t load. It may be starting up. Wait a minute, then tap Try again.</p>
        <button className="big blue" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    </div>
  )
}
