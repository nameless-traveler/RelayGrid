const mailpit = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';

interface Listing {
  messages: Array<{
    ID: string;
    Subject: string;
    To: Array<{ Address: string }>;
  }>;
}

/**
 * The text of the newest email to `address` that `wanted` accepts, waiting up to
 * ten seconds for it. Mailpit lists newest first; each test uses addresses
 * nobody else uses, so it never needs to clear the mailbox.
 */
async function textOfMail(
  address: string,
  wanted: (message: Listing['messages'][number]) => boolean,
): Promise<string | undefined> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const listing = (await (
      await fetch(`${mailpit}/api/v1/messages`)
    ).json()) as Listing;
    const message = listing.messages.find(
      (m) => m.To.some((to) => to.Address === address) && wanted(m),
    );

    if (message !== undefined) {
      const { Text } = (await (
        await fetch(`${mailpit}/api/v1/message/${message.ID}`)
      ).json()) as { Text: string };

      return Text;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return undefined;
}

/** The sign-in link in the newest email Mailpit holds for `address`. */
export async function signInLinkFor(address: string): Promise<string> {
  const text = await textOfMail(
    address,
    (m) => m.Subject === 'Your Relaygrid sign-in link',
  );
  const link =
    /https?:\/\/[^\s"<>]+\/api\/auth\/magic-link\/verify\?[^\s"<>]+/.exec(
      text ?? '',
    )?.[0];

  if (link === undefined) {
    throw new Error(`No sign-in email for ${address} reached Mailpit.`);
  }

  return link.replace(/&amp;/g, '&');
}

/** The text of the email with this subject to `address`. */
export async function mailTo(
  address: string,
  subject: string,
): Promise<string> {
  const text = await textOfMail(address, (m) => m.Subject === subject);

  if (text === undefined) {
    throw new Error(`No "${subject}" email for ${address} reached Mailpit.`);
  }

  return text;
}
