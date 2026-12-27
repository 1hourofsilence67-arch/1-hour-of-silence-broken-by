/*
 * IndexedDB guarda los archivos de audio como Blob.
 * No hay peticiones a un servidor ni subida a Internet.
 */
const Almacenamiento = (() => {
    const NOMBRE_BD = "RandomSilence";
    let apertura;

    function abrir() {
        if (!apertura) {
            apertura = new Promise((resolve, reject) => {
                const peticion = indexedDB.open(NOMBRE_BD, 1);

                peticion.onupgradeneeded = () => {
                    const bd = peticion.result;
                    bd.createObjectStore("audios", { keyPath: "id" });
                    bd.createObjectStore("configuracion");
                };

                peticion.onsuccess = () => {
                    const bd = peticion.result;
                    bd.onversionchange = () => {
                        bd.close();
                        apertura = null;
                    };
                    resolve(bd);
                };
                peticion.onerror = () => reject(peticion.error);
                peticion.onblocked = () => reject(new Error("La base de datos está bloqueada."));
            });
        }
        return apertura;
    }

    // Espera a que termine la transacción, no solo a que se ejecute la petición.
    async function operar(almacen, modo, accion) {
        const bd = await abrir();

        return new Promise((resolve, reject) => {
            const transaccion = bd.transaction(almacen, modo);
            const peticion = accion(transaccion.objectStore(almacen));

            transaccion.oncomplete = () => resolve(peticion.result);
            transaccion.onerror = () => reject(transaccion.error || peticion.error);
            transaccion.onabort = () => reject(transaccion.error || new Error("Operación cancelada."));
        });
    }

    return {
        obtenerAudios: () => operar("audios", "readonly", almacen => almacen.getAll()),
        guardarAudio: audio => operar("audios", "readwrite", almacen => almacen.put(audio)),
        eliminarAudio: id => operar("audios", "readwrite", almacen => almacen.delete(id)),
        obtenerConfiguracion: () => operar("configuracion", "readonly", almacen => almacen.get("ajustes")),
        guardarConfiguracion: ajustes => operar("configuracion", "readwrite", almacen => almacen.put(ajustes, "ajustes"))
    };
})();
