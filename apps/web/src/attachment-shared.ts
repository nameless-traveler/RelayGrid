import {
  attachmentTypes,
  createAttachmentBodySchema,
  maxAttachmentBytes,
  type CreateAttachmentBody,
} from '@relaygrid/contracts';

const extensions = Object.values(attachmentTypes)
  .flat()
  .map((extension) => `.${extension}`);

/** For the file picker's `accept`. The API decides what is taken. */
export const acceptedFiles = extensions.join(',');

const maxMegabytes = maxAttachmentBytes / (1024 * 1024);

export const fileRulesText = `${extensions.join(', ')}. ${maxMegabytes} MB at most.`;

export function fileSizeText(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * What to ask the API for, or why the file cannot be added. The type comes
 * from the name, since browsers disagree about it (Windows calls a `.csv` an
 * Excel file).
 */
export function checkFile(file: {
  name: string;
  size: number;
}): { body: CreateAttachmentBody } | { problem: string } {
  const name = file.name.toLowerCase();
  const contentType = Object.entries(attachmentTypes).find(([, endings]) =>
    endings.some((ending) => name.endsWith(`.${ending}`)),
  )?.[0];

  if (contentType === undefined) {
    return {
      problem: `That type of file cannot be added. Use ${fileRulesText}`,
    };
  }

  if (file.size === 0) {
    return { problem: 'That file is empty.' };
  }

  if (file.size > maxAttachmentBytes) {
    return { problem: `Files can be ${maxMegabytes} MB at most.` };
  }

  const body = createAttachmentBodySchema.safeParse({
    fileName: file.name,
    contentType,
    sizeBytes: file.size,
  });

  return body.success
    ? { body: body.data }
    : { problem: 'That file name cannot be used. Rename it and try again.' };
}
