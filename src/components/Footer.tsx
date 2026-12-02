export function Footer({ version }: { version: string }) {
  return (
    <footer className="footer">
      <p>
        <strong>Diff Desk</strong> <span data-site-version="">{`v${version}`}</span> · Runs entirely in your browser. Nothing is uploaded or stored.
      </p>
      <p className="other-tools">
        More tools: <a href="https://merge-pdf-local.pages.dev" rel="noopener noreferrer">Merge PDFs</a> ·{' '}
        <a href="https://json-md-view.pages.dev" rel="noopener noreferrer">JSON + Markdown viewer</a>
      </p>
    </footer>
  );
}
