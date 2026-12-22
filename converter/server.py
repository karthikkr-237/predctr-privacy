# Parts of Predctr's converter/server.py, copied word for word by scripts/publish-privacy.mjs (commit 21a6a03).
# The rest of this file (the PDF settings and the web server around it) isn't published.

# ─── converter-delete ───
# Each file gets its own temporary folder, deleted before the answer is sent
def convert(deck):
    """The deck's PDF as bytes, or None if it can't be made."""
    with one_at_a_time, tempfile.TemporaryDirectory(prefix="deck-") as folder:
        # The older .ppt format has its own mark; LibreOffice picks its reader by the name.
        source = Path(folder, "deck.ppt" if deck.startswith(b"\xd0\xcf\x11\xe0") else "deck.pptx")
        pdf = Path(folder, "deck.pdf")
        source.write_bytes(deck)
        command = [*SOFFICE, f"-env:UserInstallation=file://{PROFILE}", "--headless", "--norestore", "--nolockcheck",
                   "--convert-to", FILTER, "--outdir", folder, str(source)]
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
