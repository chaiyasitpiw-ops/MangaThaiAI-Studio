FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 user
USER user
ENV PATH=/home/user/.local/bin:$PATH HOME=/home/user
WORKDIR /home/user/app
RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu
COPY --chown=user requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=user app.py .
# Pre-download models at build time so the first request is fast
RUN python -c "import easyocr; [easyocr.Reader(l, gpu=False) for l in (['en'],['ja','en'],['ko','en'],['ch_sim','en'])]"
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860"]
