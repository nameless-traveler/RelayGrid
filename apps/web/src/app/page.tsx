import NextLink from 'next/link';

export default function HomePage() {
  return (
    <main>
      <h1>Relaygrid</h1>
      <p>
        Delivery operations for cross-functional teams: dependencies, readiness,
        decisions, and risk.
      </p>
      <p>
        <NextLink className="rg-link" href="/sign-in">
          Sign in
        </NextLink>
      </p>
    </main>
  );
}
