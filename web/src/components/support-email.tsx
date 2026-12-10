/** The imprint's contact address, where people can write when they're stuck. */
export const supportEmail = 'contact@nicowoellnitz.de';

/** {@link supportEmail} as a `mailto:` link with a full-size tap target. */
export function SupportEmailLink() {
  return (
    <a
      href={`mailto:${supportEmail}`}
      className="inline-flex min-h-[44px] items-center font-medium text-primary underline underline-offset-4"
    >
      {supportEmail}
    </a>
  );
}
