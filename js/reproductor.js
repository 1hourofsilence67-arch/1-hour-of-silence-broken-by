"use strict";

/* === 1. Elementos del HTML y estado de la aplicación === */
const $ = id => document.getElementById(id);
const ui = {
    zona: $("zona-subida"), seleccionar: $("seleccionar"), archivos: $("archivos"),
    lista: $("lista-sonidos"), vacia: $("lista-vacia"), contador: $("contador"),
    minimo: $("minimo"), maximo: $("maximo"), unidadMin: $("unidad-minimo"), unidadMax: $("unidad-maximo"),
    volumen: $("volumen"), valorVolumen: $("valor-volumen"), sinRepetir: $("sin-repetir"),
    iniciar: $("iniciar"), pausar: $("pausar"), detener: $("detener"),
    estado: $("estado"), textoEstado: $("texto-estado"), error: $("error-intervalo"),
    mensaje: $("mensaje"), ayudaBiblioteca: $("ayuda-biblioteca"), sinActivos: $("sin-activos"),
    dialogoRenombrar: $("dialogo-renombrar"), formRenombrar: $("form-renombrar"),
    nuevoNombre: $("nuevo-nombre"), cancelarRenombrar: $("cancelar-renombrar")
};

let audios = [];
let estado = "cargando"; // cargando, detenido, activo o pausado
let ocupado = false;
let persistencia = true;
let sesion = 0; // Identificador que permite cancelar operaciones asíncronas anteriores.
let ultimoAudio = null;
let excluidos = new Set();
let ajustesSesion;
let contexto;
let ganancia;
let fuente = null;
let fuentePreview = null;
let previewId = null;
let versionPreview = 0;
let idRenombrar = null;

/* === 2. Interfaz y configuración === */
function mostrarMensaje(texto, tipo = "info") {
    ui.mensaje.textContent = texto;
    ui.mensaje.dataset.tipo = tipo;
    ui.mensaje.hidden = !texto;
}

function avisarAlmacenamiento() {
    persistencia = false;
    ui.ayudaBiblioteca.textContent = "Storage is unavailable in this browser. New changes may be lost when you close the page.";
    mostrarMensaje("Local storage is unavailable. You can still use the website.", "error");
}

function leerAjustes() {
    return {
        minimo: Number(ui.minimo.value),
        maximo: Number(ui.maximo.value),
        unidadMin: Number(ui.unidadMin.value),
        unidadMax: Number(ui.unidadMax.value),
        volumen: Number(ui.volumen.value),
        sinRepetir: ui.sinRepetir.checked
    };
}

function validarIntervalo() {
    const ajustes = leerAjustes();
    const min = ajustes.minimo * ajustes.unidadMin;
    const max = ajustes.maximo * ajustes.unidadMax;

    let error = "";
    if (!Number.isInteger(ajustes.minimo) || !Number.isInteger(ajustes.maximo) ||
        min < 1 || max < 1 || min > 86400 || max > 86400) {
        error = "Enter valid durations between 1 second and 24 hours.";
    } else if (min > max) {
        error = "The minimum interval cannot exceed the maximum.";
    }

    ui.error.textContent = error;
    ui.error.hidden = !error;
    return error ? null : { min, max, sinRepetir: ajustes.sinRepetir };
}

function aplicarAjustes(ajustes) {
    if (!ajustes) return;
    ui.minimo.value = ajustes.minimo;
    ui.maximo.value = ajustes.maximo;
    ui.unidadMin.value = ajustes.unidadMin;
    ui.unidadMax.value = ajustes.unidadMax;
    ui.volumen.value = ajustes.volumen;
    ui.sinRepetir.checked = ajustes.sinRepetir;
}

function guardarAjustes() {
    if (!persistencia || !validarIntervalo()) return;
    Almacenamiento.guardarConfiguracion(leerAjustes()).catch(avisarAlmacenamiento);
}

function actualizarVolumen() {
    const volumen = Number(ui.volumen.value);
    ui.valorVolumen.value = volumen + "%";
    if (ganancia) ganancia.gain.value = volumen / 100;
}

function actualizaInterfaz() {
    const bloqueado = estado !== "detenido" || ocupado;
    const activos = audiosActivos().length;
    ui.contador.textContent = audios.length ? activos + "/" + audios.length + " enabled" : "0 audio files";
    ui.vacia.hidden = audios.length !== 0;
    ui.sinActivos.hidden = audios.length === 0 || activos > 0;

    ui.seleccionar.disabled = bloqueado;
    ui.archivos.disabled = bloqueado;
    ui.zona.classList.toggle("inactiva", bloqueado);
    ui.zona.setAttribute("aria-disabled", String(bloqueado));
    [ui.minimo, ui.maximo, ui.unidadMin, ui.unidadMax, ui.sinRepetir].forEach(elemento => {
        elemento.disabled = bloqueado;
    });
    ui.volumen.disabled = estado === "cargando";

    const intervaloValido = validarIntervalo();
    ui.iniciar.disabled = estado !== "detenido" || ocupado || activos === 0 || !intervaloValido;
    ui.pausar.disabled = estado !== "activo" && estado !== "pausado";
    ui.detener.disabled = estado !== "activo" && estado !== "pausado";
    ui.pausar.textContent = estado === "pausado" ? "▶ Resume" : "II Pause";
    ui.estado.dataset.estado = estado;
    ui.textoEstado.textContent = {
        cargando: "Loading sound library…",
        detenido: "Session stopped",
        activo: "Session running",
        pausado: "Session paused"
    }[estado];

    // La biblioteca se bloquea durante una sesión para evitar cambios inesperados.
    ui.lista.querySelectorAll("button").forEach(boton => boton.disabled = bloqueado);
}

function formatearTamano(bytes) {
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

// Los registros antiguos no tienen la propiedad "activo": se consideran activados.
function audiosActivos() {
    return audios.filter(audio => audio.activo !== false);
}

// El nombre original se conserva incluso después de renombrar un sonido.
function obtenerNombreOriginal(audio) {
    return audio.nombreOriginal || audio.archivo.name || audio.nombre;
}

function enfocarAccion(id, accion) {
    const boton = [...ui.lista.querySelectorAll("button")].find(elemento =>
        elemento.dataset.audioId === id && elemento.dataset.accion === accion);
    if (boton && !boton.disabled) boton.focus();
}

function dibujarLista() {
    ui.lista.replaceChildren();

    for (const audio of audios) {
        const elemento = document.createElement("li");
        elemento.className = "sonido";
        const activo = audio.activo !== false;
        elemento.classList.toggle("sonido-inactivo", !activo);
        const icono = document.createElement("span");
        icono.className = "icono-sonido";
        icono.textContent = "♫";
        icono.setAttribute("aria-hidden", "true");

        const datos = document.createElement("div");
        datos.className = "datos-sonido";
        const nombre = document.createElement("strong");
        nombre.className = "nombre-sonido";
        nombre.textContent = audio.nombre; // textContent evita interpretar un nombre como HTML.
        nombre.title = audio.nombre === obtenerNombreOriginal(audio) ? audio.nombre :
            audio.nombre + " (Original: " + obtenerNombreOriginal(audio) + ")";
        const tamano = document.createElement("span");
        tamano.className = "tamano-sonido";
        tamano.textContent = formatearTamano(audio.archivo.size);
        datos.append(nombre, tamano);

        const acciones = document.createElement("div");
        acciones.className = "acciones-sonido";
        // Interruptor: controla si el audio participa en las sesiones aleatorias.
        const interruptor = document.createElement("button");
        interruptor.type = "button";
        interruptor.className = "boton-estado";
        interruptor.textContent = activo ? "On" : "Off";
        interruptor.setAttribute("role", "switch");
        interruptor.setAttribute("aria-checked", String(activo));
        interruptor.setAttribute("aria-label", "Include " + audio.nombre + " in sessions");
        interruptor.title = activo ? "Exclude from sessions" : "Include in sessions";
        interruptor.dataset.audioId = audio.id;
        interruptor.dataset.accion = "activar";
        interruptor.addEventListener("click", () => cambiarEstadoAudio(audio.id));

        const reproducir = document.createElement("button");
        reproducir.type = "button";
        reproducir.className = "boton-icono";
        reproducir.textContent = previewId === audio.id ? "■" : "▶";
        reproducir.setAttribute("aria-label", (previewId === audio.id ? "Stop preview of " : "Listen to ") + audio.nombre);
        reproducir.addEventListener("click", () => reproducirPreview(audio));

        // Edita el nombre visible, nunca el archivo de audio original.
        const renombrar = document.createElement("button");
        renombrar.type = "button";
        renombrar.className = "boton-icono boton-renombrar";
        renombrar.textContent = "✎";
        renombrar.title = "Rename sound";
        renombrar.setAttribute("aria-label", "Rename " + audio.nombre);
        renombrar.dataset.audioId = audio.id;
        renombrar.dataset.accion = "renombrar";
        renombrar.addEventListener("click", () => abrirRenombrar(audio.id));

        const eliminar = document.createElement("button");
        eliminar.type = "button";
        eliminar.className = "boton-icono";
        eliminar.textContent = "×";
        eliminar.setAttribute("aria-label", "Remove " + audio.nombre);
        eliminar.addEventListener("click", () => eliminarAudio(audio.id));

        acciones.append(interruptor, reproducir, renombrar, eliminar);
        elemento.append(icono, datos, acciones);
        ui.lista.append(elemento);
    }

    actualizaInterfaz();
}

/* === 3. Añadir, eliminar y recuperar archivos locales === */
function esAudio(archivo) {
    return archivo.size > 0 && (archivo.type.startsWith("audio/") ||
        /\.(mp3|wav|ogg|m4a|aac|flac|opus|aiff|aif|webm|mp4)$/i.test(archivo.name));
}

function crearId() {
    return globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2);
}

async function agregarAudios(archivos) {
    if (estado !== "detenido" || ocupado) return;
    ocupado = true;
    actualizaInterfaz();
    let agregados = 0;
    let omitidos = 0;
    let noGuardados = 0;

    try {
        for (const archivo of archivos) {
            const duplicado = audios.some(audio => obtenerNombreOriginal(audio) === archivo.name &&
                audio.archivo.size === archivo.size && audio.modificado === archivo.lastModified);
            if (!esAudio(archivo) || duplicado) {
                omitidos++;
                continue;
            }

            const audio = { id: crearId(), nombre: archivo.name, nombreOriginal: archivo.name,
                activo: true, archivo, modificado: archivo.lastModified, creado: Date.now() };
            audios.push(audio);
            agregados++;

            if (persistencia) {
                try { await Almacenamiento.guardarAudio(audio); }
                catch { avisarAlmacenamiento(); noGuardados++; }
            } else {
                noGuardados++;
            }
        }
        mostrarMensaje(agregados + " audio file(s) added." +
            (omitidos ? " " + omitidos + " duplicate, empty or unsupported file(s) skipped." : "") +
            (noGuardados ? " Some audio files will only be available during this visit." : ""),
            noGuardados ? "error" : "info");
    } finally {
        ocupado = false;
        ui.archivos.value = "";
        dibujarLista();
    }
}

async function eliminarAudio(id) {
    if (estado !== "detenido" || ocupado) return;
    ocupado = true;
    actualizaInterfaz();
    if (previewId === id) detenerPreview();

    try {
        if (persistencia) await Almacenamiento.eliminarAudio(id);
        else mostrarMensaje("This file will only be removed from the library for this visit.", "error");
        audios = audios.filter(audio => audio.id !== id);
    } catch {
        mostrarMensaje("Could not remove the audio file from storage. Please try again.", "error");
    } finally {
        ocupado = false;
        dibujarLista();
    }
}

/* === 3.1. Activar, desactivar y renombrar sonidos === */

// IndexedDB almacena el objeto completo del audio con el mismo ID.
// No se crea una copia adicional ni se modifica el Blob.
async function actualizarAudio(id, cambios, mensaje, accion) {
    if (estado !== "detenido" || ocupado) return false;
    const audio = audios.find(elemento => elemento.id === id);
    if (!audio) return false;

    const actualizado = { ...audio, nombreOriginal: obtenerNombreOriginal(audio), ...cambios };
    ocupado = true;
    actualizaInterfaz();

    try {
        if (persistencia) {
            await Almacenamiento.guardarAudio(actualizado);
            Object.assign(audio, actualizado);
            mostrarMensaje(mensaje);
        } else {
            // Si el almacenamiento no está disponible, los cambios son temporales.
            Object.assign(audio, actualizado);
            mostrarMensaje(mensaje + " Changes are only saved for this visit.", "error");
        }
        return true;
    } catch {
        mostrarMensaje("Could not save the sound changes. Please try again.", "error");
        return false;
    } finally {
        ocupado = false;
        dibujarLista();
        enfocarAccion(id, accion);
    }
}

async function cambiarEstadoAudio(id) {
    const audio = audios.find(elemento => elemento.id === id);
    if (!audio) return;
    const activo = audio.activo === false;
    await actualizarAudio(id, { activo },
        activo ? "Sound enabled." : "Sound disabled.", "activar");
}

function abrirRenombrar(id) {
    if (estado !== "detenido" || ocupado || ui.dialogoRenombrar.open) return;
    const audio = audios.find(elemento => elemento.id === id);
    if (!audio) return;

    idRenombrar = id;
    ui.nuevoNombre.value = audio.nombre;
    ui.nuevoNombre.setCustomValidity("");
    ui.dialogoRenombrar.showModal();
    ui.nuevoNombre.focus();
    ui.nuevoNombre.select();
}

async function guardarNombre(evento) {
    evento.preventDefault();
    if (idRenombrar === null || estado !== "detenido" || ocupado) return;

    const nombre = ui.nuevoNombre.value.trim();
    if (!nombre) {
        ui.nuevoNombre.setCustomValidity("Enter a sound name.");
        ui.nuevoNombre.reportValidity();
        return;
    }

    const id = idRenombrar;
    const audio = audios.find(elemento => elemento.id === id);
    if (!audio) return;
    ui.dialogoRenombrar.close();
    if (audio.nombre !== nombre) {
        await actualizarAudio(id, { nombre }, "Sound renamed.", "renombrar");
    }
}

/* === 4. Web Audio API: preparar y reproducir sonido === */

// El contexto se activa después de pulsar Iniciar o Escuchar para respetar
// las restricciones de reproducción automática de los navegadores.
async function activarAudio() {
    if (!contexto) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) throw new Error("This browser does not support Web Audio.");
        contexto = new AudioContext();
        ganancia = contexto.createGain();
        ganancia.connect(contexto.destination);
        actualizarVolumen();

        contexto.addEventListener("statechange", () => {
            if (estado === "activo" && contexto.state !== "running") {
                ui.textoEstado.textContent = "Session waiting for the browser";
            } else if (estado === "activo") {
                ui.textoEstado.textContent = "Session running";
            }
        });
    }
    // Incluso si figura como running, puede haber una suspensión pendiente.
    await contexto.resume();
}

async function decodificar(audio) {
    const datos = await audio.archivo.arrayBuffer();
    return contexto.decodeAudioData(datos);
}

function crearFuente(buffer) {
    const nueva = contexto.createBufferSource();
    nueva.buffer = buffer;
    nueva.connect(ganancia);
    return nueva;
}

function cancelarFuente(nodo) {
    if (!nodo) return;
    nodo.onended = null;
    try { nodo.stop(); } catch { /* Puede haber terminado ya. */ }
    nodo.disconnect();
}

function detenerPreview() {
    versionPreview++;
    cancelarFuente(fuentePreview);
    fuentePreview = null;
    previewId = null;
}

async function reproducirPreview(audio) {
    if (estado !== "detenido" || ocupado) return;
    const eraElMismo = previewId === audio.id;
    detenerPreview();
    if (eraElMismo) {
        dibujarLista();
        return;
    }

    const version = versionPreview;
    previewId = audio.id;
    dibujarLista();

    try {
        await activarAudio();
        if (version !== versionPreview || estado !== "detenido") return;
        const buffer = await decodificar(audio);
        if (version !== versionPreview || estado !== "detenido") return;

        const nodo = crearFuente(buffer);
        fuentePreview = nodo;
        nodo.onended = () => {
            if (version !== versionPreview) return;
            nodo.disconnect();
            fuentePreview = null;
            previewId = null;
            if (estado === "detenido") contexto.suspend().catch(() => {});
            dibujarLista();
        };
        nodo.start();
    } catch {
        if (version !== versionPreview) return;
        detenerPreview();
        mostrarMensaje("Could not play “" + audio.nombre + "”. Check the file format.", "error");
        dibujarLista();
    }
}

/* === 5. Lógica de reproducción aleatoria === */

// Devuelve un valor entre mínimo y máximo, expresado en segundos.
function tiempoAleatorio(minimo, maximo) {
    return minimo + Math.random() * (maximo - minimo);
}

function elegirAudio() {
    let disponibles = audiosActivos().filter(audio => !excluidos.has(audio.id));
    if (ajustesSesion.sinRepetir && disponibles.length > 1) {
        disponibles = disponibles.filter(audio => audio.id !== ultimoAudio);
    }
    return disponibles[Math.floor(Math.random() * disponibles.length)];
}

// Se programa el sonido con el reloj de Web Audio en lugar de depender de
// setTimeout, que puede ralentizarse mucho en las pestañas de segundo plano.
// No se muestra el instante elegido en la interfaz.
async function programarSiguiente(idSesion) {
    if (idSesion !== sesion || (estado !== "activo" && estado !== "pausado")) return;

    const audio = elegirAudio();
    if (!audio) {
        detenerSesion();
        mostrarMensaje("No playable audio files are available. Try a different format.", "error");
        return;
    }

    const instante = contexto.currentTime + tiempoAleatorio(ajustesSesion.min, ajustesSesion.max);

    try {
        const buffer = await decodificar(audio);
        if (idSesion !== sesion) return; // Se pulsó Detener mientras se leía el archivo.

        const nodo = crearFuente(buffer);
        fuente = nodo;
        // Si un archivo tarda mucho en decodificarse, no puede empezar en el pasado.
        nodo.start(Math.max(instante, contexto.currentTime));

        nodo.onended = () => {
            if (idSesion !== sesion || fuente !== nodo) return;
            nodo.disconnect();
            fuente = null;
            ultimoAudio = audio.id;
            // Solo al terminar un sonido se programa el siguiente.
            programarSiguiente(idSesion);
        };
    } catch {
        if (idSesion !== sesion) return;
        excluidos.add(audio.id);
        mostrarMensaje("Skipped “" + audio.nombre + "” because it could not be played.", "error");
        programarSiguiente(idSesion);
    }
}

async function iniciarSesion() {
    const ajustes = validarIntervalo();
    if (estado !== "detenido" || ocupado || !ajustes || !audiosActivos().length) return;
    mostrarMensaje("");
    detenerPreview();
    ajustesSesion = ajustes;
    ultimoAudio = null;
    excluidos = new Set();
    const idSesion = ++sesion;
    estado = "activo";
    dibujarLista();

    try {
        await activarAudio();
        if (idSesion !== sesion) return;
        // La primera reproducción también tiene un tiempo de espera aleatorio.
        programarSiguiente(idSesion);
    } catch {
        if (idSesion !== sesion) return;
        detenerSesion();
        mostrarMensaje("The browser did not allow audio playback. Please try again.", "error");
    }
}

async function pausarSesion() {
    if (estado !== "activo" && estado !== "pausado") return;
    const idSesion = sesion;
    try {
        if (estado === "activo") {
            estado = "pausado";
            actualizaInterfaz();
            // Suspender el contexto congela el reloj de audio y cualquier sonido.
            if (contexto) await contexto.suspend();
        } else {
            estado = "activo";
            actualizaInterfaz();
            await activarAudio();
        }
    } catch {
        if (idSesion !== sesion) return;
        detenerSesion();
        mostrarMensaje("Could not change the playback state.", "error");
    }
}

function detenerSesion() {
    sesion++; // Invalida el sonido programado y cualquier decodificación pendiente.
    cancelarFuente(fuente);
    fuente = null;
    estado = "detenido";
    ultimoAudio = null;
    actualizaInterfaz();
    // Se deja el contexto suspendido cuando no hay una sesión ni vista previa.
    if (contexto && contexto.state === "running") contexto.suspend().catch(() => {});
}

/* === 6. Eventos e inicio === */
ui.seleccionar.addEventListener("click", () => ui.archivos.click());
ui.archivos.addEventListener("change", () => agregarAudios([...ui.archivos.files]));

// Si se suelta un archivo fuera de la zona de carga, evita que el navegador
// abandone la web y abra ese archivo.
window.addEventListener("dragover", evento => evento.preventDefault());
window.addEventListener("drop", evento => evento.preventDefault());
ui.zona.addEventListener("dragover", evento => {
    evento.preventDefault();
    if (estado === "detenido" && !ocupado) ui.zona.classList.add("arrastrando");
});
ui.zona.addEventListener("dragleave", evento => {
    if (!ui.zona.contains(evento.relatedTarget)) ui.zona.classList.remove("arrastrando");
});
ui.zona.addEventListener("drop", evento => {
    evento.preventDefault();
    ui.zona.classList.remove("arrastrando");
    agregarAudios([...evento.dataTransfer.files]);
});

[ui.minimo, ui.maximo, ui.unidadMin, ui.unidadMax, ui.sinRepetir].forEach(elemento => {
    elemento.addEventListener("input", actualizaInterfaz);
    elemento.addEventListener("change", guardarAjustes);
});
ui.volumen.addEventListener("input", actualizarVolumen);
ui.volumen.addEventListener("change", guardarAjustes);
ui.iniciar.addEventListener("click", iniciarSesion);
ui.pausar.addEventListener("click", pausarSesion);
ui.detener.addEventListener("click", detenerSesion);

// El diálogo permite guardar con Enter o cancelar con Escape.
ui.formRenombrar.addEventListener("submit", guardarNombre);
ui.nuevoNombre.addEventListener("input", () => ui.nuevoNombre.setCustomValidity(""));
ui.cancelarRenombrar.addEventListener("click", () => ui.dialogoRenombrar.close());
ui.dialogoRenombrar.addEventListener("close", () => {
    const id = idRenombrar;
    idRenombrar = null;
    ui.nuevoNombre.setCustomValidity("");
    if (id !== null) enfocarAccion(id, "renombrar");
});

async function iniciarAplicacion() {
    actualizaInterfaz();

    try {
        const guardados = await Almacenamiento.obtenerAudios();
        // Compatibilidad con la biblioteca de versiones anteriores.
        audios = guardados.map(audio => ({
            ...audio,
            nombreOriginal: obtenerNombreOriginal(audio),
            activo: audio.activo !== false
        })).sort((a, b) => a.creado - b.creado);
        aplicarAjustes(await Almacenamiento.obtenerConfiguracion());
    } catch {
        avisarAlmacenamiento();
    }

    actualizarVolumen();
    estado = "detenido";
    dibujarLista();
}

iniciarAplicacion();
