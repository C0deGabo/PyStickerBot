"use strict";

const qrcode = require("qrcode-terminal");
const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");
const pino = require("pino");
const readline = require("readline");

// ======================================================
// CONFIGURACIÓN
// ======================================================

const API = "http://127.0.0.1:8000";
const AUTH_DIR = path.join(__dirname, "auth_info");
const TMP_DIR = path.join(__dirname, "tmp");
// ======================================================
// CONFIGURAR FFMPEG Y FFPROBE EN WINDOWS
// ======================================================

// ======================================================
// CONFIGURACIÓN PORTABLE DE FFMPEG Y FFPROBE
// ======================================================

if (process.platform === "win32") {
  const packagesRoot = path.join(
    process.env.LOCALAPPDATA || "",
    "Microsoft",
    "WinGet",
    "Packages",
  );

  if (fs.existsSync(packagesRoot)) {
    const packageDir = fs
      .readdirSync(packagesRoot, {
        withFileTypes: true,
      })
      .find(
        (entry) =>
          entry.isDirectory() && entry.name.startsWith("Gyan.FFmpeg.Shared_"),
      );

    if (packageDir) {
      const installRoot = path.join(packagesRoot, packageDir.name);

      const binDir = fs
        .readdirSync(installRoot, {
          withFileTypes: true,
        })
        .filter(
          (entry) => entry.isDirectory() && entry.name.startsWith("ffmpeg-"),
        )
        .map((entry) => path.join(installRoot, entry.name, "bin"))
        .find(
          (dir) =>
            fs.existsSync(path.join(dir, "ffmpeg.exe")) &&
            fs.existsSync(path.join(dir, "ffprobe.exe")),
        );

      if (binDir) {
        process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH || ""}`;

        process.env.FFMPEG_PATH = path.join(binDir, "ffmpeg.exe");

        process.env.FFPROBE_PATH = path.join(binDir, "ffprobe.exe");

        console.log("FFmpeg y FFprobe detectados en Windows.");
      }
    }
  }
} else {
  // Linux, Termux y macOS utilizan las rutas del sistema.
  console.log("FFmpeg y FFprobe se buscarán en el PATH del sistema.");
}

fs.mkdirSync(TMP_DIR, { recursive: true });

const logger = pino({ level: "warn" });
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

// ======================================================
// ESTADO GLOBAL
// ======================================================

let baileys = null;
let sendSoundSticker = null;
let currentSocket = null;
let connectionMethod = null;
let pairingNumber = "";
let pairingRequested = false;
let connectionInProgress = false;
let reconnectTimer = null;
const pendingSoundVideos = new Map();
let reconnectAttempts = 0;
let stopping = false;

// ======================================================
// UTILIDADES DE CONSOLA
// ======================================================

function preguntar(texto) {
  return new Promise((resolve) => {
    rl.question(texto, (respuesta) => resolve(respuesta.trim()));
  });
}

async function elegirConexion() {
  console.log("\n===== PYSTICKERBOT =====");
  console.log("1. Conectar mediante QR");
  console.log("2. Conectar mediante código numérico");

  const opcion = await preguntar("\nSelecciona una opción: ");

  if (opcion === "1") return "qr";
  if (opcion === "2") return "pairing";

  console.log("Opción no válida.");
  return elegirConexion();
}

async function pedirNumeroVinculacion() {
  while (true) {
    const numero = await preguntar(
      "\nIntroduce tu número con código de país, sin + ni espacios: ",
    );

    if (/^\d{8,15}$/.test(numero)) return numero;

    console.log(
      "Número no válido. Introduce solo dígitos, incluido el código de país.",
    );
  }
}

// El proyecto original reconoce una sesión si existe registered O account.
function isLinked(creds) {
  return Boolean(creds?.registered || creds?.account);
}

// ======================================================
// CARGA DE BAILEYS 7 (ESM DESDE COMMONJS)
// ======================================================

async function cargarBaileys() {
  if (baileys) return baileys;

  baileys = await import("@whiskeysockets/baileys");

  const soundStickerModule = await import("wa-sound-sticker");

  if (typeof soundStickerModule.installSoundStickerCodec !== "function") {
    throw new Error("No se pudo cargar installSoundStickerCodec.");
  }

  if (typeof soundStickerModule.sendSoundSticker !== "function") {
    throw new Error("No se pudo cargar sendSoundSticker.");
  }

  // Activar el formato de WhatsApp Sound Stickers.
  soundStickerModule.installSoundStickerCodec(baileys.proto);

  // Guardar la función para enviar stickers con sonido.
  sendSoundSticker = soundStickerModule.sendSoundSticker;

  if (typeof baileys.default !== "function") {
    throw new Error("No se pudo cargar makeWASocket.");
  }

  console.log("Baileys 7 y codec de stickers con sonido preparados.");

  return baileys;
}

// ======================================================
// OBTENER VERSIÓN DE WHATSAPP WEB
// ======================================================

async function obtenerVersion(b) {
  let latest = null;

  if (typeof b.fetchLatestWaWebVersion === "function") {
    try {
      latest = await b.fetchLatestWaWebVersion();
    } catch (error) {
      console.warn(
        "No se pudo consultar la versión directa de WhatsApp Web:",
        error.message,
      );
    }
  }

  if (
    (!latest?.version || latest.isLatest === false) &&
    typeof b.fetchLatestBaileysVersion === "function"
  ) {
    latest = await b.fetchLatestBaileysVersion();
  }

  if (!latest?.version || !Array.isArray(latest.version)) {
    throw new Error(
      "Baileys no pudo obtener una versión válida de WhatsApp Web.",
    );
  }

  return latest;
}

// ======================================================
// RECONEXIÓN CONTROLADA: UN SOLO TEMPORIZADOR
// ======================================================

function programarReconection(ms, motivo) {
  if (stopping || reconnectTimer) return;

  console.log(motivo);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    conectarWhatsApp().catch((error) => {
      console.error("Error durante la reconexión:", error.message);
    });
  }, ms);
}

// ======================================================
// CONEXIÓN WHATSAPP
// ======================================================

async function conectarWhatsApp() {
  if (stopping || connectionInProgress) return;

  connectionInProgress = true;

  try {
    const b = await cargarBaileys();

    const {
      default: makeWASocket,
      useMultiFileAuthState,
      DisconnectReason,
      makeCacheableSignalKeyStore,
      Browsers,
      downloadMediaMessage,
    } = b;

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const linked = isLinked(state.creds);

    if (linked) {
      connectionMethod = "saved";
    } else if (!connectionMethod) {
      connectionMethod = await elegirConexion();

      if (connectionMethod === "pairing") {
        pairingNumber = await pedirNumeroVinculacion();
      }
    }

    const { version, isLatest } = await obtenerVersion(b);

    console.log("Versión de WhatsApp Web:", version.join("."));
    console.log("¿Es la última versión?:", isLatest);

    const sock = makeWASocket({
      version,
      browser: Browsers.ubuntu("Chrome"),
      logger,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      connectTimeoutMs: 60000,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async () => undefined,
    });

    currentSocket = sock;
    let socketClosed = false;
    let pairingTimer = null;

    // Guardar los cambios de credenciales y estado de registro.
    sock.ev.on("creds.update", async () => {
      try {
        await saveCreds();
      } catch (error) {
        console.error(
          "No se pudieron guardar las credenciales:",
          error.message,
        );
      }
    });

    // Registrar eventos ANTES de solicitar el código de vinculación.
    sock.ev.on(
      "connection.update",
      async ({ connection, lastDisconnect, qr }) => {
        if (sock !== currentSocket || stopping) return;

        if (qr && connectionMethod === "qr") {
          console.log(
            "\nEscanea el QR desde WhatsApp > Dispositivos vinculados:",
          );
          qrcode.generate(qr, { small: true });
        }

        // Código numérico.
        if (
          qr &&
          connectionMethod === "pairing" &&
          !linked &&
          !pairingRequested &&
          pairingNumber
        ) {
          pairingRequested = true;

          try {
            const code = await sock.requestPairingCode(pairingNumber);

            console.log("\n================================");
            console.log("CÓDIGO DE VINCULACIÓN:");
            console.log(code);
            console.log("================================");

            console.log(
              "En WhatsApp: Dispositivos vinculados > Vincular con número de teléfono.",
            );

            console.log(
              "Mantén PyStickerBot abierto hasta que indique que está conectado.",
            );
          } catch (error) {
            pairingRequested = false;
            console.error("Error solicitando el código:", error.message);
          }
        }

        if (connection === "open") {
          reconnectAttempts = 0;
          pairingRequested = false;

          console.log("\n================================");
          console.log("PyStickerBot conectado correctamente a WhatsApp.");
          console.log("================================");
        }

        if (connection === "close") {
          socketClosed = true;

          if (pairingTimer) clearTimeout(pairingTimer);

          const error = lastDisconnect?.error;

          const code = Number(
            error?.output?.statusCode ??
              error?.data?.reason ??
              error?.statusCode,
          );

          console.error("\nConexión de WhatsApp cerrada.");
          console.dir(error, { depth: 5, colors: true });
          console.log("Código de desconexión:", code);

          if (sock !== currentSocket) return;

          currentSocket = null;

          if (code === DisconnectReason.loggedOut || code === 401) {
            console.error("WhatsApp rechazó o cerró la sesión.");
            console.error("No se borrará auth_info automáticamente.");
            console.error(
              "Para volver a vincular será necesario respaldar y renovar la sesión.",
            );

            stopping = true;
            rl.close();
            return;
          }

          if (code === 515 || code === DisconnectReason.restartRequired) {
            reconnectAttempts = 0;

            if (!isLinked(state.creds)) {
              pairingRequested = false;
            }

            programarReconection(
              2000,
              "WhatsApp solicita reiniciar la conexión. Reintentando...",
            );

            return;
          }

          reconnectAttempts += 1;

          const delay = Math.min(5000 * 2 ** (reconnectAttempts - 1), 60000);

          if (!isLinked(state.creds)) {
            pairingRequested = false;
          }

          programarReconection(
            delay,
            `Conexión cerrada. Nuevo intento en ${Math.round(delay / 1000)} segundos...`,
          );
        }
      },
    );

    // ==================================================
    // RECEPCIÓN Y PROCESAMIENTO DE MENSAJES
    // ==================================================

    sock.ev.on("messages.upsert", async ({ messages = [], type }) => {
      if (type !== "notify") return;
      if (sock !== currentSocket || stopping) return;

      for (const msg of messages) {
        if (!msg.message) continue;
        if (sock !== currentSocket || stopping) return;

        const text = (
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          msg.message.imageMessage?.caption ||
          msg.message.videoMessage?.caption ||
          msg.message.documentMessage?.caption ||
          ""
        ).trim();

        // ==========================================
        // RECIBIR AUDIO INDEPENDIENTE PARA #ss
        // ==========================================

        const chatId = msg.key.remoteJid;
        const pendingSound = pendingSoundVideos.get(chatId);

        const audioMessage =
          msg.message.audioMessage ||
          (msg.message.documentMessage?.mimetype?.startsWith("audio/")
            ? msg.message.documentMessage
            : null);

        if (pendingSound && audioMessage) {
          let audioPath;

          try {
            const audioBuffer = await downloadMediaMessage(
              {
                key: msg.key,
                message: msg.message,
              },
              "buffer",
              {},
              {
                logger,
                reuploadRequest: sock.updateMediaMessage,
              },
            );

            const mime = (audioMessage.mimetype || "").split(";")[0];

            const extensionByMime = {
              "audio/ogg": ".ogg",
              "audio/mpeg": ".mp3",
              "audio/mp4": ".m4a",
              "audio/aac": ".aac",
              "audio/wav": ".wav",
              "audio/x-wav": ".wav",
              "audio/webm": ".webm",
            };

            const ext =
              extensionByMime[mime] ||
              path.extname(audioMessage.fileName || "") ||
              ".ogg";

            audioPath = path.join(TMP_DIR, `sound-${Date.now()}${ext}`);

            fs.writeFileSync(audioPath, audioBuffer);

            await sendSoundSticker(sock, chatId, {
              filePath: pendingSound.videoPath,
              audioPath,
              fit: "cover",
              packName: "PyStickerBot",
              publisher: "PyStickerBot",
              emojis: ["🔊"],
            });

            await sock.sendMessage(chatId, {
              text: "¡Sticker animado con tu audio independiente creado correctamente! 🔊",
            });
          } catch (error) {
            console.error(
              "Error creando sticker con audio independiente:",
              error.message,
            );

            await sock.sendMessage(chatId, {
              text: "No pude combinar el video y el audio. Verifica que ambos archivos sean compatibles.",
            });
          } finally {
            clearTimeout(pendingSound.timer);
            pendingSoundVideos.delete(chatId);

            fs.promises.unlink(pendingSound.videoPath).catch(() => {});

            if (audioPath) {
              fs.promises.unlink(audioPath).catch(() => {});
            }
          }

          continue;
        }

        // MENÚ
        if (text === "#menu") {
          await sock.sendMessage(
            msg.key.remoteJid,
            {
              text:
                "🤖 *PyStickerBot*\n\n" +
                "📷 #s - Sticker normal\n" +
                "✍️ #s Feliz cumpleaños - Sticker con texto\n" +
                "🔊 #ss - Sticker con audio original\n" +
                "🎵 #ssa - Sticker con audio independiente\n" +
                "📋 #menu - Mostrar este menú",
            },
            { quoted: msg },
          );

          continue;
        }

        // COMANDO STICKER
        const isSeparateAudioCommand = /^#ssa(?:\s|$)/i.test(text);
        const isSoundCommand = /^#ss(?:\s|$)/i.test(text);
        const isStickerCommand = /^#s(?:\s|$)/i.test(text);

        if (!isSeparateAudioCommand && !isSoundCommand && !isStickerCommand) {
          continue;
        }
        const overlayText = text.replace(/^#ss?\b\s*/i, "").trim();

        const context = msg.message.extendedTextMessage?.contextInfo;
        const quoted = context?.quotedMessage;
        const mediaMessage = quoted || msg.message;

        const hasMedia = Boolean(
          mediaMessage.imageMessage ||
          mediaMessage.videoMessage ||
          mediaMessage.documentMessage,
        );

        if (!hasMedia) {
          await sock.sendMessage(
            msg.key.remoteJid,
            {
              text: "Envía #s junto con una foto o video, o responde a un archivo multimedia con #s.",
            },
            { quoted: msg },
          );

          continue;
        }

        const documentMime = mediaMessage.documentMessage?.mimetype || "";

        if (
          mediaMessage.documentMessage &&
          !documentMime.startsWith("image/") &&
          !documentMime.startsWith("video/")
        ) {
          await sock.sendMessage(
            msg.key.remoteJid,
            { text: "El archivo debe ser una imagen o un video." },
            { quoted: msg },
          );

          continue;
        }

        let localPath;

        try {
          const mediaKey = quoted
            ? {
                remoteJid: msg.key.remoteJid,
                id: context.stanzaId,
                participant: context.participant,
                fromMe: false,
              }
            : msg.key;

          const buffer = await downloadMediaMessage(
            { key: mediaKey, message: mediaMessage },
            "buffer",
            {},
            {
              logger,
              reuploadRequest: sock.updateMediaMessage,
            },
          );

          const mime =
            mediaMessage.imageMessage?.mimetype ||
            mediaMessage.videoMessage?.mimetype ||
            documentMime;

          let ext = ".jpg";

          if (mime === "image/png") ext = ".png";
          else if (mime === "image/webp") ext = ".webp";
          else if (mime === "image/gif") ext = ".gif";
          else if (mime.startsWith("video/") || mediaMessage.videoMessage)
            ext = ".mp4";

          localPath = path.join(
            TMP_DIR,
            `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`,
          );

          fs.writeFileSync(localPath, buffer);

          // ==========================================
          // #ss: STICKER CON AUDIO ORIGINAL DEL VIDEO
          // ==========================================

          if (isSoundCommand) {
            if (
              !mediaMessage.videoMessage &&
              !documentMime.startsWith("video/")
            ) {
              await sock.sendMessage(
                chatId,
                {
                  text: "Envía un video con #ss para conservar su audio original.",
                },
                { quoted: msg },
              );

              continue;
            }

            await sendSoundSticker(sock, chatId, {
              filePath: localPath,
              useVideoAudio: true,
              fit: "cover",
              packName: "PyStickerBot",
              publisher: "PyStickerBot",
              emojis: ["🔊"],
            });

            console.log("Sticker con audio original enviado.");

            continue;
          }

          // ==========================================
          // #ssa: VIDEO CON AUDIO INDEPENDIENTE
          // ==========================================

          if (isSeparateAudioCommand) {
            if (
              !mediaMessage.videoMessage &&
              !documentMime.startsWith("video/")
            ) {
              await sock.sendMessage(
                chatId,
                {
                  text: "Envía un video con #ssa para agregarle otro audio.",
                },
                { quoted: msg },
              );

              continue;
            }

            const previous = pendingSoundVideos.get(chatId);

            if (previous) {
              clearTimeout(previous.timer);
              fs.promises.unlink(previous.videoPath).catch(() => {});
              pendingSoundVideos.delete(chatId);
            }

            const videoPath = localPath;

            const timer = setTimeout(async () => {
              const pending = pendingSoundVideos.get(chatId);

              if (pending?.videoPath === videoPath) {
                pendingSoundVideos.delete(chatId);

                fs.promises.unlink(videoPath).catch(() => {});

                try {
                  await sock.sendMessage(chatId, {
                    text: "Se venció el tiempo para enviar el audio. Vuelve a enviar el video con #ssa.",
                  });
                } catch (error) {
                  console.error("Error avisando vencimiento:", error.message);
                }
              }
            }, 120000);

            pendingSoundVideos.set(chatId, {
              videoPath,
              timer,
            });

            // Conservar el video mientras esperamos el audio.
            localPath = null;

            await sock.sendMessage(
              chatId,
              {
                text: "¡Video recibido!\n\nAhora envíame el archivo de audio independiente que quieres agregar al sticker.\n\nTienes 2 minutos.",
              },
              { quoted: msg },
            );

            continue;
          }

          const form = new FormData();

          form.append("file", fs.createReadStream(localPath), {
            filename: path.basename(localPath),
          });

          form.append("command", "#s");
          form.append("text", overlayText);

          const response = await axios.post(`${API}/sticker`, form, {
            headers: form.getHeaders(),
            responseType: "arraybuffer",
            maxBodyLength: Infinity,
            timeout: 120000,
          });

          if (sock !== currentSocket || stopping) continue;

          await sock.sendMessage(
            msg.key.remoteJid,
            { sticker: Buffer.from(response.data) },
            { quoted: msg },
          );
        } catch (error) {
          console.error("Error procesando archivo:", error.message);

          if (sock === currentSocket && !stopping) {
            try {
              await sock.sendMessage(
                msg.key.remoteJid,
                {
                  text: "No pude crear el sticker. Verifica que Python y FFmpeg estén funcionando.",
                },
                { quoted: msg },
              );
            } catch (sendError) {
              console.error(
                "No se pudo enviar el mensaje de error:",
                sendError.message,
              );
            }
          }
        } finally {
          if (localPath) {
            fs.promises.unlink(localPath).catch(() => {});
          }
        }
      }
    });

    // Respaldo para solicitar el código si no llega el evento QR.
    if (connectionMethod === "pairing" && !linked && pairingNumber) {
      pairingTimer = setTimeout(async () => {
        if (
          sock !== currentSocket ||
          socketClosed ||
          stopping ||
          pairingRequested
        ) {
          return;
        }

        pairingRequested = true;

        try {
          const code = await sock.requestPairingCode(pairingNumber);

          console.log("\n================================");
          console.log("CÓDIGO DE VINCULACIÓN:");
          console.log(code);
          console.log("================================");

          console.log(
            "En WhatsApp: Dispositivos vinculados > Vincular con número de teléfono.",
          );
        } catch (error) {
          pairingRequested = false;

          console.error("Error solicitando el código:", error.message);
        }
      }, 3000);
    }
  } finally {
    connectionInProgress = false;
  }
}

// ======================================================
// CIERRE CONTROLADO
// ======================================================

process.on("SIGINT", () => {
  console.log("\nCerrando PyStickerBot...");

  stopping = true;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (currentSocket) {
    currentSocket.end(undefined);
    currentSocket = null;
  }

  rl.close();
  process.exit(0);
});

process.on("unhandledRejection", (error) => {
  console.error("Promesa no controlada:", error?.message || error);
});

// ======================================================
// EJECUCIÓN
// ======================================================

conectarWhatsApp().catch((error) => {
  console.error("No se pudo iniciar PyStickerBot:", error.message);

  process.exitCode = 1;
});
