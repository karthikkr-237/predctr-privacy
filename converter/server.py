# Parts of Predctr's converter/server.py, copied word for word by scripts/publish-privacy.mjs (commit 225843c).
# The rest of this file (the PDF settings and the web server around it) isn't published.

# ─── converter-delete ───
# Each file gets its own temporary folder, deleted before the answer is sent
def convert(deck):
    """The file's PDF as bytes, or None if it can't be made."""
    kind = kind_of(deck)
    if not kind:
        return None
    with one_at_a_time, tempfile.TemporaryDirectory(prefix="deck-") as folder:
        source = Path(folder, kind[0])  # LibreOffice picks its reader by the name
        pdf = Path(folder, "deck.pdf")
        source.write_bytes(deck)
        command = [*SOFFICE, f"-env:UserInstallation=file://{PROFILE}", "--headless", "--norestore", "--nolockcheck",
                   "--convert-to", FILTER % kind[1], "--outdir", folder, str(source)]
        run = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        try:
            run.wait(TIMEOUT)
        except subprocess.TimeoutExpired:
            # soffice starts a second process that does the work: stop the whole group, or it would hold the profile.
            os.killpg(run.pid, signal.SIGKILL) if hasattr(os, "killpg") else run.kill()
            run.wait()
            return None
        data = pdf.read_bytes() if pdf.exists() else b""
        return data if data.startswith(b"%PDF") else None

# ─── converter-log ───
# Nothing about a request is logged
    def log_message(self, *_):
        pass
