/** Only the known image stack. Neither pip arguments nor package names come from skill text. */
export function usesImageStack(source: Uint8Array) {
  const imports = new Set<string>();
  for (const line of new TextDecoder().decode(source).split("\n")) {
    const statement = /^\s*(?:from\s+([\w.]+)\s+import\b|import\s+([^#;]+))/.exec(line);
    if (!statement) continue;
    for (const name of (statement[1] ?? statement[2] ?? "").split(",")) {
      const module = /^\s*(\w+)/.exec(name)?.[1];
      if (module) imports.add(module);
    }
  }
  return ["cv2", "numpy", "PIL"].every((name) => imports.has(name));
}

// Run on the agent's computer, never the server. Prefer the installed interpreter. A new environment is
// published only after it imports all three modules, so a timeout or another simultaneous run cannot break it.
export const IMAGE_PYTHON = `import os, subprocess, sys, tempfile
from pathlib import Path

def ready(python):
    return subprocess.run([python, "-c", "import sys; sys.path = [p for p in sys.path if p]; import cv2, numpy, PIL.Image"],
                          stderr=subprocess.DEVNULL).returncode == 0

python = sys.executable
if not ready(python):
    root = Path(__file__).resolve().parent
    env = root / ("images-v1-%s.%s" % sys.version_info[:2])
    exe = "Scripts/python.exe" if os.name == "nt" else "bin/python"
    if not env.exists():
        with tempfile.TemporaryDirectory(dir=root) as folder:
            build = Path(folder) / "env"
            subprocess.run([python, "-I", "-m", "venv", build], check=True)
            numpy, opencv = ("2.4.2", "4.13.0.92") if sys.version_info >= (3, 14) else ("2.2.6", "4.12.0.88")
            subprocess.run([build / exe, "-I", "-m", "pip", "--isolated", "--disable-pip-version-check",
                            "install", "--quiet", "--only-binary=:all:", "numpy==" + numpy,
                            "opencv-python-headless==" + opencv, "Pillow==12.1.1"], check=True)
            if not ready(build / exe):
                sys.exit("The image environment could not load OpenCV, NumPy and Pillow.")
            try:
                build.rename(env)
            except OSError:
                if not env.exists():
                    raise
    python = str(env / exe)
sys.exit(subprocess.run([python, *sys.argv[1:]]).returncode)
`;
