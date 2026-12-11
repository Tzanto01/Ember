import { registerPlugin } from '@capacitor/core';
import { env } from '../env';

/** The custom native plugin (`PrintPage`, Android only): opens the system print dialog for the web view. */
export interface PrintPagePlugin {
  print(options: { jobName: string }): Promise<void>;
}

const PrintPage = registerPlugin<PrintPagePlugin>('PrintPage');

/**
 * Opens the system print dialog for the page, where "Save as PDF" is one of the printers. `title` is the document
 * title while it is open, which the browser and Android take as the PDF's title and file name, then the previous title
 * comes back. Rejects when the app cannot print.
 */
export async function printPage(title: string): Promise<void> {
  const previous = document.title;
  const restore = () => {
    document.title = previous;
  };
  document.title = title;
  try {
    if (env.native) {
      await PrintPage.print({ jobName: title });
      restore();
      return;
    }
    window.addEventListener('afterprint', restore, { once: true });
    window.print();
  } catch (error) {
    window.removeEventListener('afterprint', restore);
    restore();
    throw error;
  }
}
