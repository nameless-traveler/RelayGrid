const mailpit = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';

interface Listing {
  messages: Array<{ ID: string; To: Array<{ Address: string }> }>;
}

/**
 * The sign-in link in the newest email Mailpit holds for `address`. Mailpit
 * lists newest first; each test uses an address nobody else uses, so it never
 * needs to clear the mailbox.
 */
export async function signInLinkFor(address: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const listing = (await (
      await fetch(`${mailpit}/api/v1/messages`)
    ).json()) as Listing;
    const message = listing.messages.find((m) =>
      m.To.some((to) => to.Address === address),
    );

    if (message !== undefined) {
      const { Text } = (await (
        await fetch(`${mailpit}/api/v1/message/${message.ID}`)
      ).json()) as { Text: string };
      const link =
        /https?:\/\/[^\s"<>]+\/api\/auth\/magic-link\/verify\?[^\s"<>]+/.exec(
          Text,
        )?.[0];

      if (link !== undefined) {
        return link.replace(/&amp;/g, '&');
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`No sign-in email for ${address} reached Mailpit.`);
}
