import { Bug, RotateCw } from "lucide-react";
import { Component, type ReactNode } from "react";
import { backend, call } from "~/lib/backend";
import { Button, Empty } from "~/ui";

const { platform } = backend.start;

const report = (error: Error) =>
  `https://github.com/DavidNiessen/xrpc/issues/new?${new URLSearchParams({
    template: "bug.yml",
    title: `Interface: ${error.message}`.slice(0, 120),
    version: platform.version,
    details: `${error.stack ?? error.message}`.slice(0, 3000),
  })}`;

/** Keeps a mistake in one part of the interface from taking the rest with it. */
export class Broken extends Component<
  { children: ReactNode /** Going elsewhere is another try. */; at?: string },
  { error: Error | null }
> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidUpdate({ at }: { at?: string }) {
    if (at !== this.props.at && this.state.error) this.setState({ error: null });
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert">
        <Empty
          title="This broke"
          actions={
            <>
              <Button kind="primary" onClick={() => location.reload()}>
                <RotateCw /> Load it again
              </Button>
              <Button onClick={() => void call("open_url", { url: report(error) })}>
                <Bug /> Report it
              </Button>
            </>
          }
        >
          Your presence is not affected, it runs outside of this window.{" "}
          <span className="selectable mono small">{error.message}</span>
        </Empty>
      </div>
    );
  }
}
