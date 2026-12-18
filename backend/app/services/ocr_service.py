import io
import pdfplumber
import pytesseract
from PIL import Image


def extract_text_from_bytes(content: bytes, filename: str) -> str:
    lower_name = filename.lower()

    if lower_name.endswith((".txt", ".md", ".csv")):
        return content.decode("utf-8", errors="replace").strip()

    if lower_name.endswith(".pdf"):
        pages: list[str] = []
        with pdfplumber.open(io.BytesIO(content)) as pdf:
            for page in pdf.pages:
                text = page.extract_text() or ""
                if text.strip():
                    pages.append(text.strip())
        extracted = "\n\n".join(pages).strip()
        if not extracted:
            raise ValueError("PDF contained no selectable text. Try uploading an image scan or pasting the receipt text.")
        return extracted

    if lower_name.endswith((".png", ".jpg", ".jpeg", ".webp")):
        image = Image.open(io.BytesIO(content))
        try:
            text = pytesseract.image_to_string(image).strip()
        except pytesseract.TesseractNotFoundError as exc:
            raise RuntimeError(
                "Tesseract OCR binary is not installed on this host. Install tesseract-ocr or run via Docker."
            ) from exc
        if not text:
            raise ValueError("OCR could not detect readable text in the uploaded image.")
        return text

    raise ValueError(f"Unsupported file format for '{filename}'. Use PDF, PNG, JPG, WEBP, or TXT.")
