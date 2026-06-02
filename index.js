import makeWASocket, { useMultiFileAuthState, DisconnectReason, downloadMediaMessage } from '@whiskeysockets/baileys'
import OpenAI from 'openai';
import p from "pino";
import dotenv from 'dotenv';
import QRcode from "qrcode";
import fs from 'fs';

dotenv.config();


const client = new OpenAI({
    apiKey: process.env.GROQ_API_KEY,
    baseURL: 'https://api.groq.com/openai/v1',
});

const historico = {};

async function generateResponse(prompt, remetente,) {

    if (!historico[remetente]) {
        historico[remetente] = [];
    }

    if (historico[remetente].length > 20) {
        historico[remetente] = historico[remetente].slice(-20);
    }

    historico[remetente].push({ role: 'user', content: prompt });

    const response = await client.chat.completions.create({
        model: 'openai/gpt-oss-20b',
        messages: [
            {role: 'system', content: 'Do you are a virtual asssitent for whatsapp, do you are obrigated a help the user with any questions, speak in portuguese'},
             ...historico[remetente]
        ],
        temperature: 0.2,
    });

    historico[remetente].push({ role: 'assistant', content: response.choices[0].message.content });

    return response.choices[0].message.content;
}

async function analizeImage(prompt, imageUrl, remetente) {

    if (!historico[remetente]) {
        historico[remetente] = [];
    }

    if (historico[remetente].length > 20) {
        historico[remetente] = historico[remetente].slice(-20);
    }

    const response = await client.chat.completions.create({
        model: 'meta-llama/llama-4-scout-17b-16e-instruct',
        messages: [
            { role: 'system', content: 'Você é um assistente virtual para whatsapp, responda sempre em português.' },
            ...historico[remetente],
            {role: 'user', content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: imageUrl } }
            ]}
        ],
        temperature: 0.2,
    });
    historico[remetente].push({ role: 'user', content:  `[imagem] ${prompt}`});
    historico[remetente].push({ role: 'assistant', content: response.choices[0].message.content });  

    return response.choices[0].message.content;
}


async function connect() {
    const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
    

    const sock = makeWASocket({
        auth: state,
        logger: p({ level: 'silent' }),
        markOnlineOnConnect: false,
        
    }); 

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', async (data) => {
        const message = data.messages[0];
        const text = message.message.conversation || '';
        const remetente = message.key.remoteJid;
        
                 
            
        if (data.type !== 'append') {
            if (message.message.stickerMessage) {
                sock.sendMessage(remetente, { text: 'Figurinha bonita!' });
                return;
            }

            if (message.message.imageMessage) {

                const resultado = await downloadMediaMessage(message, 'buffer');
                const base64 = resultado.toString('base64');
                const imageUrl = `data:image/jpeg;base64,${base64}`;

                const pergunta = message.message.imageMessage.caption || 'O que tem nessa imagem?';
                
                const resposta = await analizeImage(pergunta, imageUrl, remetente);

                sock.sendMessage(remetente, { text: resposta });
                console.log(historico[remetente]);
            }

            if(text) {
                const mensage = await generateResponse(text, remetente);
                sock.sendMessage(remetente, { text: mensage });
                console.log(historico[remetente]);
            }

        }
        
    }); 



    sock.ev.on('connection.update', async (update) => {
        const codeV = process.env.CODE === 'true';
        const numero = process.env.NUMBER;

        const {connection, lastDisconnect, qr} = update;
            
        if (connection === 'close') {
            const codigo = lastDisconnect?.error?.output?.statusCode;

            if (codigo === DisconnectReason.restartRequired) {
                console.log('Reiniciando conexão...');
                connect();

            }else if (codigo === DisconnectReason.loggedOut) {
                fs.rmSync('./auth_info', { recursive: true, force: true });
                connect();
            }else{
                connect();
            }
        }

        if (codeV) {
            if(qr) {
                const code = await sock.requestPairingCode(numero);
                console.log('Código de pareamento:', code);
            };

        }else{
            if(qr) {
                console.log(await QRcode.toString(qr, {type: 'svg'}));
                }
            }
    }); 

}

connect();