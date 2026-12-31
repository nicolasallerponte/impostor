# Visor PDF local

Extensión para Chrome y Edge que abre tus PDF locales en un visor propio. En Chrome se ve como el visor de Chrome y en Edge como el de Edge; la carpeta es la misma para los dos. No usa internet: todo lo que necesita está aquí dentro.

## Instalar

Hazlo una vez en cada navegador:

1. Abre `chrome://extensions` (o `edge://extensions`) y activa el **modo de desarrollador**.
2. Pulsa **Cargar descomprimida** y elige esta carpeta (`visor-pdf`).
3. Entra en **Detalles** de la extensión y activa **Permitir acceso a las URL de archivo**.

A partir de ahí, cualquier PDF local que abras en ese navegador sale en este visor. Para volver al original, desactiva la extensión.

## Diferencias con los originales

- La barra de direcciones muestra `chrome-extension://…` en vez de la ruta del archivo. Es una limitación de los navegadores.
- «Guardar» pregunta dónde la primera vez, porque una extensión no puede sobrescribir el archivo sin permiso.
- Se imprime a 150 ppp, como imagen.
- El texto añadido permite elegir tamaño y color, pero no fuente ni negrita.
- El marcador resalta texto si empiezas sobre texto, y a mano alzada si empiezas fuera. Edge tiene un interruptor para eso.
- «Traducir», «Preguntar a la IA» (donde Edge pone Copilot) y «Guardar en Drive» están en su sitio, pero sin conectar.

## Código

| Archivo | Qué hace |
|---|---|
| `background.js` | Redirige `file://….pdf` al visor |
| `viewer.js` | Visor, herramientas y las dos barras (`chromeToolbar`, `edgeToolbar`) |
| `viewer.css` | Las dos apariencias (`.chrome` y `.edge`) |
| `vendor/pdfjs/` | [PDF.js](https://mozilla.github.io/pdf.js/) 6.5.438 de Mozilla (Apache 2.0) |
| `icons/` | Material Symbols (Apache 2.0) y Fluent UI System Icons (MIT) |

Para ver la otra apariencia sin cambiar de navegador, abre `viewer.html?skin=edge` o `viewer.html?skin=chrome` dentro de la extensión.
