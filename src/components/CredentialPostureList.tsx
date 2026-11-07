import type { CredentialPosture } from "@/domain/credential-posture";

/** Entered, verified and live, each on its own line. */
export function CredentialPostureList({ posture }: { posture: CredentialPosture }) {
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {posture.lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
