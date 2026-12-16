// In temporary storage the version is a digest. A new entry can have the
// same bytes, so both the selected revision and digest must still match.
export function sameProject(context, current, bound) {
  return current.version === bound.version && (context.storage !== 'temporary' ||
    !!bound.acceptedRevision && current.acceptedRevision === bound.acceptedRevision);
}

export function checkSelection(context, file, selection) {
  if ((selection?.sha256 && selection.sha256 !== file.sha256) ||
      (context.storage === 'temporary' && selection &&
       (!selection.acceptedRevision || selection.acceptedRevision !== file.acceptedRevision))) {
    throw Error('The project changed after it was selected. Reopen it from Files.');
  }
}

export function writeDestination(context, path, bytes, expected) {
  if (!expected) return context.files.write(path, bytes, null);
  if (context.storage !== 'temporary') return context.files.write(path, bytes, expected.version);
  if (!expected.acceptedRevision || !expected.version) {
    throw Error('The destination cannot be verified. Choose a new filename.');
  }
  // Keep the observed revision through the dialog, worker and storage commit.
  return context.files.write(path, bytes, expected.version, {previousRevision:expected.acceptedRevision});
}
