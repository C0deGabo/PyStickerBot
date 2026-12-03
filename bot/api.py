
from pathlib import Path
import tempfile
import subprocess
import os
import shutil

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import FileResponse
from PIL import Image, ImageDraw, ImageFont

app = FastAPI(title="PyStickerBot API", version="0.2.0")

ROOT = Path(__file__).resolve().parent.parent
TMP = ROOT / "bridge" / "tmp"
TMP.mkdir(parents=True, exist_ok=True)

MAX_UPLOAD = 50 * 1024 * 1024
# ======================================================
# DETECCIÓN PORTABLE DE FFMPEG Y FFPROBE
# ======================================================

def find_media_executable(name: str) -> str:
    env_name = "FFMPEG_PATH" if name == "ffmpeg" else "FFPROBE_PATH"

    configured = os.environ.get(env_name)

    if configured and Path(configured).is_file():
        return configured

    detected = shutil.which(name)

    if detected:
        return detected

    # Alternativa para instalaciones de FFmpeg mediante WinGet.
    if os.name == "nt":
        packages = (
            Path(os.environ.get("LOCALAPPDATA", ""))
            / "Microsoft" / "WinGet" / "Packages"
        )

        if packages.exists():
            for package in packages.glob("Gyan.FFmpeg.Shared_*"):
                for executable in package.glob(
                    f"ffmpeg-*/bin/{name}.exe"
                ):
                    if executable.is_file():
                        return str(executable)

    raise RuntimeError(
        f"No se encontró {name}. Instala FFmpeg y verifica su PATH."
    )


FFMPEG = find_media_executable("ffmpeg")
FFPROBE = find_media_executable("ffprobe")

print("FFmpeg detectado:", FFMPEG)
print("FFprobe detectado:", FFPROBE)
MAX_TEXT_LENGTH = 120


# ======================================================
# FUENTE PARA EL TEXTO
# ======================================================

def get_font(size):
    fonts = [
        Path("C:/Windows/Fonts/arialbd.ttf"),
        Path("C:/Windows/Fonts/seguisb.ttf"),
        Path("C:/Windows/Fonts/arial.ttf"),
    ]

    for font_path in fonts:
        if font_path.exists():
            return ImageFont.truetype(str(font_path), size)

    return ImageFont.load_default()


# ======================================================
# DIBUJAR TEXTO SOBRE EL STICKER
# ======================================================

def draw_sticker_text(image, text):
    text = " ".join(text.split())

    if not text:
        return image

    draw = ImageDraw.Draw(image)

    max_width = 460
    max_height = 155
    selected = None

    for size in range(48, 19, -2):
        font = get_font(size)
        lines = []
        current = ""

        for word in text.split():
            candidate = f"{current} {word}".strip()

            if draw.textlength(candidate, font=font) <= max_width:
                current = candidate
            else:
                if current:
                    lines.append(current)
                current = word

        if current:
            lines.append(current)

        if len(lines) > 3:
            continue

        formatted = "\n".join(lines)

        bbox = draw.multiline_textbbox(
            (0, 0),
            formatted,
            font=font,
            spacing=5,
            align="center",
            stroke_width=3,
        )

        width = bbox[2] - bbox[0]
        height = bbox[3] - bbox[1]

        if width <= max_width and height <= max_height:
            selected = (font, formatted, bbox)
            break

    if selected is None:
        raise ValueError("El texto es demasiado largo para el sticker.")

    font, formatted, bbox = selected

    width = bbox[2] - bbox[0]
    height = bbox[3] - bbox[1]

    x = (512 - width) // 2 - bbox[0]
    y = 512 - height - 22 - bbox[1]

    draw.multiline_text(
        (x, y),
        formatted,
        font=font,
        fill="white",
        stroke_width=3,
        stroke_fill="black",
        spacing=5,
        align="center",
    )

    return image


# ======================================================
# CONVERTIR IMAGEN A WEBP
# ======================================================

def image_to_webp(src: Path, dest: Path, text: str = ""):
    with Image.open(src) as im:
        im = im.convert("RGBA")

        im.thumbnail(
            (512, 512),
            Image.Resampling.LANCZOS
        )

        canvas = Image.new(
            "RGBA",
            (512, 512),
            (0, 0, 0, 0)
        )

        x = (512 - im.width) // 2
        y = (512 - im.height) // 2

        canvas.alpha_composite(im, (x, y))

        if text:
            draw_sticker_text(canvas, text)

        canvas.save(
            dest,
            "WEBP",
            quality=85,
            method=6
        )


# ======================================================
# AGREGAR TEXTO A WEBP ANIMADO
# ======================================================

def add_text_to_animated_webp(src: Path, dest: Path, text: str):
    frames = []
    durations = []

    with Image.open(src) as animation:
        loop = animation.info.get("loop", 0)

        for index in range(animation.n_frames):
            animation.seek(index)

            frame = animation.convert("RGBA").copy()

            frame = draw_sticker_text(frame, text)

            frames.append(frame)

            durations.append(
                animation.info.get("duration", 100)
            )

    if not frames:
        raise ValueError("No se pudieron leer los fotogramas del video.")

    frames[0].save(
        dest,
        format="WEBP",
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=loop,
        quality=85,
        method=6,
    )

    for frame in frames:
        frame.close()


# ======================================================
# CONVERTIR VIDEO A WEBP ANIMADO
# ======================================================

def video_to_webp(src: Path, dest: Path, text: str = ""):
    cmd = [
        FFMPEG,
        "-y",
        "-i", str(src),
        "-t", "6",
        "-vf",
        "fps=12,scale=512:512:force_original_aspect_ratio=decrease,"
        "pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
        "-an",
        "-loop", "0",
        "-vcodec", "libwebp",
        "-lossless", "0",
        "-q:v", "60",
        "-preset", "picture",
        str(dest),
    ]

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True
    )

    if result.returncode != 0 or not dest.exists():
        raise RuntimeError(result.stderr[-1200:])

    if text:
        text_output = dest.with_name(
            dest.stem + "_text.webp"
        )

        try:
            add_text_to_animated_webp(
                dest,
                text_output,
                text
            )

            os.replace(text_output, dest)

        finally:
            if text_output.exists():
                text_output.unlink()


# ======================================================
# API
# ======================================================

@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "PyStickerBot"
    }


@app.post("/sticker")
async def create_sticker(
    file: UploadFile = File(...),
    command: str = Form("#s"),
    text: str = Form(""),
):
    suffix = Path(
        file.filename or "upload"
    ).suffix.lower()

    allowed = {
        ".jpg", ".jpeg", ".png",
        ".webp", ".gif",
        ".mp4", ".mov", ".mkv"
    }

    if suffix not in allowed:
        raise HTTPException(
            400,
            "Formato no compatible"
        )

    text = text.strip()

    if len(text) > MAX_TEXT_LENGTH:
        raise HTTPException(
            400,
            "El texto no puede superar los 120 caracteres."
        )

    data = await file.read()

    if len(data) > MAX_UPLOAD:
        raise HTTPException(
            413,
            "Archivo demasiado grande (máximo 50 MB)"
        )

    with tempfile.NamedTemporaryFile(
        delete=False,
        suffix=suffix,
        dir=TMP
    ) as f:
        f.write(data)
        source = Path(f.name)

    output = source.with_name(
        source.stem + "_sticker.webp"
    )

    try:
        if suffix in {".mp4", ".mov", ".mkv"}:
            video_to_webp(
                source,
                output,
                text
            )
        else:
            image_to_webp(
                source,
                output,
                text
            )

        return FileResponse(
            output,
            media_type="image/webp",
            filename="sticker.webp"
        )

    except Exception as exc:
        raise HTTPException(
            500,
            f"No se pudo crear el sticker: {exc}"
        )

    finally:
        source.unlink(missing_ok=True)
