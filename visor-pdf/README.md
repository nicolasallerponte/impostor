# Visor PDF local

Extensión para Chrome y Edge que abre tus PDF locales en un visor propio. En Chrome se ve como el visor de Chrome y en Edge como el de Edge; la carpeta es la misma para los dos. No usa internet: el visor está entero aquí y el chat habla solo con Ollama, en tu propio ordenador.

## Instalar

Hazlo una vez en cada navegador:

1. Abre `chrome://extensions` (o `edge://extensions`) y activa el **modo de desarrollador**.
2. Pulsa **Cargar descomprimida** y elige esta carpeta (`visor-pdf`).
3. Entra en **Detalles** de la extensión y activa **Permitir acceso a las URL de archivo**.

A partir de ahí, cualquier PDF local que abras en ese navegador sale en este visor. Para volver al original, desactiva la extensión.

## Chat con el PDF

Necesita [Ollama](https://ollama.com/download) y un modelo. Una vez instalado Ollama, en una terminal:

```
ollama pull qwen3.5:4b
```

Con una gráfica de 16 GB, mejor `ollama pull gemma4:12b`: en ejercicios con cálculos acierta bastante más. El de arriba es para equipos sin gráfica y sirve para dudas cortas. Los dos se equivocan sin avisar.

Pulsa **Chat con IA** en la barra: se abre un panel a la derecha. Ahí se escribe la pregunta y se elige el modelo entre los que haya instalados. Cada pestaña tiene su conversación, que se borra al cerrarla.

- El visor mira si el modelo ha cabido en la gráfica. Si cabe, le pasa mucho más texto; si no, poco, para que no tarde demasiado (`CPU` y `GPU`, al principio de `chat.js`).
- Un PDF corto se le pasa entero. De uno largo recibe solo los fragmentos que más se parecen a la pregunta, así que un resumen es aproximado. El parecido es por palabras: conviene preguntar en el idioma del PDF.
- Un PDF escaneado, sin texto, no se puede preguntar.

## Diferencias con los originales

- El botón «Chat con IA» y su panel no están en los originales. En Edge ocupa el sitio de «Pregúntale a Copilot».
- La barra de direcciones muestra `chrome-extension://…` en vez de la ruta del archivo. Es una limitación de los navegadores.
- «Guardar» pregunta dónde la primera vez, porque una extensión no puede sobrescribir el archivo sin permiso.
- Se imprime a 150 ppp, como imagen.
- En el panel de texto de Chrome funcionan el tamaño y el color. Fuente, negrita, cursiva, subrayado, tachado y alineación están solo a la vista.
- «Traducir» y «Guardar en Google Drive» están en su sitio, pero sin conectar.
- La insignia de Adobe en Edge es decorativa: aquí las páginas las dibuja PDF.js.
- La barra de búsqueda va dentro de la página: los píxeles de arriba, que en la original pisan la barra del navegador, quedan cortados, y no aparece el icono de lupa en la barra de direcciones. Su posición depende de los botones de cada navegador: Alt + arrastrar la coloca y se recuerda.

## Código

| Archivo | Qué hace |
|---|---|
| `background.js` | Redirige `file://….pdf` al visor |
| `viewer.js` | Visor, herramientas y las dos barras (`chromeToolbar`, `edgeToolbar`) |
| `chat.js` | Chat con el modelo local: qué texto del PDF recibe y la conversación |
| `viewer.css` | Las dos apariencias (`.chrome` y `.edge`) |
| `vendor/pdfjs/` | [PDF.js](https://mozilla.github.io/pdf.js/) 6.5.438 de Mozilla (Apache 2.0) |
| `vendor/roboto/` | Fuente [Roboto](https://fonts.google.com/specimen/Roboto) (OFL 1.1), la que usa Chrome |
| `icons/` | Material Symbols (Apache 2.0) y Fluent UI System Icons (MIT) |

Para ver la otra apariencia sin cambiar de navegador, abre `viewer.html?skin=edge` o `viewer.html?skin=chrome` dentro de la extensión.
