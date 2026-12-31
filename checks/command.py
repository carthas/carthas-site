"""Run the owner command as its own process, with a stand-in for the Mac's security chip."""

from pathlib import Path
import sys

from chat.command import carthas_chat

if __name__ == "__main__":
    address, key, patience, *words = sys.argv[1:]
    helper = ("node", "checks/authorize.ts")
    sys.exit(carthas_chat.main(words, address, helper, Path(key), float(patience)))
