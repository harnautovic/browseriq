export async function readExclusions() {
  const { excludedIds } = await chrome.storage.local.get("excludedIds");
  if (excludedIds === undefined) return new Set<string>();
  if (!Array.isArray(excludedIds) || !excludedIds.every(id => typeof id === "string")) {
    throw new Error("Invalid folder preferences");
  }
  return new Set<string>(excludedIds);
}
