/**
 * Release-bearing files: every tracked file that embeds a TAG or repo literal.
 * The version gate, the bump generator, and their fixtures share this list so a
 * new release-bearing file cannot be missing from one of them. The literals stay
 * in these standalone files because `curl | bash` installs have no sibling file
 * to read.
 */
export const RELEASE_FILES = [
  "install.sh",
  "README.md",
  "src/installer/main.ts",
  "src/installer/checksum.ts",
] as const;
