import { buildAppFlavor, OFFICIAL_APP_FLAVOR_ID } from "@t3tools/shared/appFlavor";
import type { SVGProps } from "react";

// Closed with Z alone, not the last H: a flavor's build swaps the usual spelling of this path for
// its own letter (scripts/lib/flavor-brand-text.ts), and this one has to stay the official T.
const LETTER_T = "M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93Z";
// A flavor's own first letter, drawn to the T's height and weight.
const LETTER_D =
  "M17 37H38.5C53.5 37 63 48 63 65C63 82 53.5 93 38.5 93H17V37ZM29.96 47.56V82.44H37.8C45.6 82.44 50 76.2 50 65C50 53.8 45.6 47.56 37.8 47.56H29.96Z";
const DIGIT_3 =
  "M86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z";

/** This build's mark, or with `flavor` the mark of the app a server is. */
export function T3Wordmark({
  flavor = buildAppFlavor.id,
  ...props
}: SVGProps<SVGSVGElement> & { readonly flavor?: string }) {
  return (
    <svg {...props} viewBox="15.5309 37 94.3941 56.96" xmlns="http://www.w3.org/2000/svg">
      <path
        d={(flavor === OFFICIAL_APP_FLAVOR_ID ? LETTER_T : LETTER_D) + DIGIT_3}
        fill="currentColor"
        fillRule="evenodd"
      />
    </svg>
  );
}
