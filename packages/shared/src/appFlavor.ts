/**
 * A flavor is a build of this source that installs and runs beside the official app: it has its
 * own bundle id, Electron profile and home directory, so neither app can open the other's state.
 */
export interface AppFlavor {
  readonly id: string;
  readonly baseName: string;
  readonly appId: string;
  /** Folder under the OS app-data directory. Electron's single-instance lock is keyed to it. */
  readonly userDataName: string;
  /** Folder under the user's home that holds the server state. */
  readonly homeDirName: string;
  readonly artifactPrefix: string;
  /** The terminal command the desktop app installs. */
  readonly cliName: string;
  /** The scheme of links other apps open this one with. Pages inside the app stay on `t3code`. */
  readonly linkScheme: string;
  /** Where this flavor's server listens by default, so a flavor never takes the official app's port. */
  readonly defaultPort: number;
  /** Only the official app imports its old profiles, reports usage, and obeys its managed policy. */
  readonly official: boolean;
}

const OFFICIAL_FLAVOR: AppFlavor = {
  id: "t3",
  baseName: "T3 Code",
  appId: "com.t3tools.t3code",
  userDataName: "t3code-v2",
  homeDirName: ".t3",
  artifactPrefix: "T3-Code",
  cliName: "t3",
  linkScheme: "t3code",
  defaultPort: 3773,
  official: true,
};

const APP_FLAVORS: Readonly<Record<string, AppFlavor>> = {
  t3: OFFICIAL_FLAVOR,
  d3: {
    id: "d3",
    baseName: "D3 Code",
    appId: "com.dhee9000.d3code",
    userDataName: "d3code",
    homeDirName: ".d3",
    artifactPrefix: "D3-Code",
    cliName: "d3",
    linkScheme: "d3code",
    defaultPort: 3774,
    official: false,
  },
};

export const APP_FLAVOR_ENV = "T3CODE_APP_FLAVOR";

export function resolveAppFlavor(id: string | undefined): AppFlavor {
  const flavor = APP_FLAVORS[id?.trim() || OFFICIAL_FLAVOR.id];
  if (flavor === undefined) {
    throw new Error(
      `Unknown app flavor "${id}". Known flavors: ${Object.keys(APP_FLAVORS).join(", ")}.`,
    );
  }
  return flavor;
}

/** What a server that names no flavor in its descriptor is. */
export const OFFICIAL_APP_FLAVOR_ID = OFFICIAL_FLAVOR.id;

// A flavor's build renames every "T3 Code" in its bundle (scripts/lib/flavor-brand-text.ts). The
// no-break space keeps this one naming the official app there too.
const OFFICIAL_APP_NAME = "T3\u00A0Code";

/** The app's name for a flavor id, or the id itself for a flavor this build does not know. */
export const appFlavorName = (id: string): string =>
  id === OFFICIAL_APP_FLAVOR_ID ? OFFICIAL_APP_NAME : (APP_FLAVORS[id]?.baseName ?? id);

/** The flavors that can be installed beside `flavor` on one machine. */
export const otherAppFlavors = (flavor: AppFlavor): ReadonlyArray<AppFlavor> =>
  Object.values(APP_FLAVORS).filter((other) => other.id !== flavor.id);

declare const __T3CODE_APP_FLAVOR__: string | undefined;

/** The flavor of this build. The bundler replaces the constant; a run from source is official. */
export const buildAppFlavor = resolveAppFlavor(
  typeof __T3CODE_APP_FLAVOR__ === "undefined" ? undefined : __T3CODE_APP_FLAVOR__,
);

/** Rewrites a link on a flavor's own scheme to the `t3code` form every link reader expects. */
export function toOfficialLinkScheme(url: string, flavor: AppFlavor = buildAppFlavor): string {
  const prefix = `${flavor.linkScheme}:`;
  return url.toLowerCase().startsWith(prefix)
    ? `${OFFICIAL_FLAVOR.linkScheme}:${url.slice(prefix.length)}`
    : url;
}
