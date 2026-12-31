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
- En el panel de texto de Chrome funcionan el tamaño y el color. Fuente, negrita, cursiva, subrayado, tachado y alineación están solo a la vista.
- «Traducir», «Pregúntale a Copilot» (el hueco para la IA local) y «Guardar en Google Drive» están en su sitio, pero sin conectar.
- La insignia de Adobe en Edge es decorativa: aquí las páginas las dibuja PDF.js.
- La barra de búsqueda va dentro de la página: los píxeles de arriba, que en la original pisan la barra del navegador, quedan cortados, y no aparece el icono de lupa en la barra de direcciones. Su posición depende de los botones de cada navegador: Alt + arrastrar la coloca y se recuerda.

## Código

| Archivo | Qué hace |
|---|---|
| `background.js` | Redirige `file://….pdf` al visor |
| `viewer.js` | Visor, herramientas y las dos barras (`chromeToolbar`, `edgeToolbar`) |
| `viewer.css` | Las dos apariencias (`.chrome` y `.edge`) |
| `vendor/pdfjs/` | [PDF.js](https://mozilla.github.io/pdf.js/) 6.5.438 de Mozilla (Apache 2.0) |
| `vendor/roboto/` | Fuente [Roboto](https://fonts.google.com/specimen/Roboto) (OFL 1.1), la que usa Chrome |
| `icons/` | Material Symbols (Apache 2.0) y Fluent UI System Icons (MIT) |

Para ver la otra apariencia sin cambiar de navegador, abre `viewer.html?skin=edge` o `viewer.html?skin=chrome` dentro de la extensión.
