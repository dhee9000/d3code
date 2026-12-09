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
  /** Only the official app claims the `t3code` URL schemes and imports its old profiles. */
  readonly official: boolean;
}

const OFFICIAL_FLAVOR: AppFlavor = {
  id: "t3",
  baseName: "T3 Code",
  appId: "com.t3tools.t3code",
  userDataName: "t3code-v2",
  homeDirName: ".t3",
  artifactPrefix: "T3-Code",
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
