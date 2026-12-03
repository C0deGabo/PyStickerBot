
# 🤖 PyStickerBot

Bot de WhatsApp para crear stickers normales, personalizados, animados y con sonido.

PyStickerBot combina Python, Node.js, Baileys y FFmpeg para procesar imágenes, videos y archivos de audio.

## ✨ Características

- Stickers normales a partir de fotografías y videos.
- Stickers con texto personalizado.
- Stickers animados con el sonido original del video.
- Stickers animados con un archivo de audio independiente.
- Vinculación de WhatsApp mediante QR o código numérico.
- Procesamiento de imágenes mediante Python y Pillow.
- Procesamiento de video y audio mediante FFmpeg.

## 📱 Comandos de WhatsApp

| Comando | Función |
|---|---|
| `#menu` | Mostrar los comandos |
| `#s` | Crear un sticker normal |
| `#s Feliz cumpleaños` | Crear sticker con texto |
| `#ss` | Crear sticker con el audio original del video |
| `#ssa` | Crear sticker con video y audio independiente |

### Ejemplo de uso de #ssa

1. Envía un video acompañado de `#ssa`.
2. El bot solicita el archivo de audio.
3. Envía el audio que deseas utilizar.
4. El bot combina el video y el audio para crear el sticker.

## 🧩 Arquitectura

```text
PyStickerBot/
│
├── bot/
│   ├── __init__.py
│   └── api.py
│
├── bridge/
│   ├── index.js
│   ├── package.json
│   └── package-lock.json
│
├── requirements.txt
├── README.md
└── .gitignore
```

### Tecnologías

- Python y FastAPI: procesamiento de archivos.
- Pillow: edición de imágenes y texto.
- Node.js: conexión con WhatsApp.
- Baileys 7: comunicación con WhatsApp Web.
- wa-sound-sticker: stickers con sonido.
- FFmpeg y FFprobe: procesamiento multimedia.

## 💻 Instalación en Windows

### 1. Instalar los requisitos

Instala:

- Python 3.10 o superior.
- Node.js 24 LTS recomendado.
- Git.
- FFmpeg y FFprobe.

Comprueba las instalaciones:

```powershell
python --version
node --version
npm --version
ffmpeg -version
ffprobe -version
```

### 2. Descargar PyStickerBot

Reemplaza USUARIO por el nombre de tu cuenta de GitHub:

```powershell
git clone https://github.com/C0deGabo/PyStickerBot.git
cd PyStickerBot
```

### 3. Instalar Python

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

### 4. Instalar Node.js

```powershell
cd bridge
npm ci
cd ..
```

### 5. Iniciar PyStickerBot

Se necesitan dos terminales.

**Terminal 1: servidor Python**

Desde la carpeta principal:

```powershell
.\.venv\Scripts\python.exe -m uvicorn bot.api:app --host 127.0.0.1 --port 8000
```

**Terminal 2: conexión WhatsApp**

```powershell
cd bridge
npm start
```

Selecciona QR o código numérico y vincula WhatsApp.

## 📱 Instalación en Android con Termux

**Estado: experimental, pendiente de validación completa.**

Instala Termux desde una fuente oficial:

- F-Droid: https://f-droid.org/packages/com.termux/
- GitHub: https://github.com/termux/termux-app/releases

No mezcles versiones de Termux de distintas fuentes.

### 1. Instalar dependencias

En Termux:

```bash
pkg update -y && pkg upgrade -y

pkg install -y git python python-pip
pkg install -y nodejs-lts npm ffmpeg
pkg install -y clang make ndk-sysroot libjpeg-turbo
```

### 2. Descargar el proyecto

```bash
cd ~

git clone https://github.com/C0deGabo/PyStickerBot.git

cd PyStickerBot
```

### 3. Instalar Python

```bash
python -m venv .venv

source .venv/bin/activate

python -m pip install -r requirements.txt
```

### 4. Instalar Node.js

```bash
cd bridge

npm ci

cd ..
```

### 5. Iniciar los servicios

Utiliza dos sesiones de Termux.

**Sesión 1: Python**

```bash
cd ~/PyStickerBot

source .venv/bin/activate

uvicorn bot.api:app --host 127.0.0.1 --port 8000
```

**Sesión 2: WhatsApp**

```bash
cd ~/PyStickerBot/bridge

npm start
```

Vincula WhatsApp mediante QR o código numérico.

**Importante sobre Android:** la dependencia `sharp` de los stickers con sonido no dispone de binarios oficiales precompilados para Android. La instalación con `npm ci` y el funcionamiento de `#ss` y `#ssa` deben comprobarse en Termux antes de considerar esta plataforma compatible.

## 🐧 Linux

Requisitos:

- Python 3.10 o superior.
- Node.js 20 o superior.
- Git.
- FFmpeg y FFprobe.

Instala las dependencias equivalentes de tu distribución y utiliza los mismos pasos de instalación de Python y Node.js descritos para Windows, adaptando los comandos de terminal.

## 🔐 Seguridad

No publiques ni compartas:

- `bridge/auth_info/`
- `bridge/auth_info_401_backup/`
- `bridge/creds_backup.json`
- `.env`
- Archivos de autenticación de WhatsApp.

Cada instalación debe crear y conservar sus propias credenciales localmente.

No compartas tu sesión de WhatsApp ni subas las credenciales al repositorio.

## ⚠️ Aviso

PyStickerBot utiliza Baileys, una integración no oficial con WhatsApp Web.

Su funcionamiento depende de los cambios que WhatsApp realice en su protocolo y puede presentar interrupciones.

El uso de integraciones no oficiales puede implicar restricciones para la cuenta de WhatsApp.

Los stickers con sonido también dependen de que la función esté habilitada en el dispositivo receptor.

Se recomienda utilizar un número de prueba.

## 🙌 Proyecto

PyStickerBot es un proyecto de automatización multimedia para WhatsApp.

Las dependencias de terceros conservan sus respectivas licencias y atribuciones.
