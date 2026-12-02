import { createVirtualPrinterServer, type ReceivedVirtualTicket } from './virtual-printer.js';

function printBox(ticket: ReceivedVirtualTicket): void {
  const border = '='.repeat(40);
  console.log(`\n${border}`);
  console.log(`[SANAL YAZICI: ${ticket.printerName}] (${ticket.raw.length} bayt)`);
  console.log(border);
  console.log(ticket.text.trimEnd());
  console.log(`${border}\n`);
}

const barPrinter = createVirtualPrinterServer({
  name: 'Bar Yazıcı',
  host: '127.0.0.1',
  port: 9100,
  onTicket: printBox,
});

const kitchenPrinter = createVirtualPrinterServer({
  name: 'Mutfak Yazıcı',
  host: '127.0.0.1',
  port: 9101,
  onTicket: printBox,
});

const barPort = await barPrinter.start();
const kitchenPort = await kitchenPrinter.start();

console.log(`Sanal yazıcılar dinlemede:`);
console.log(`  - Bar Yazıcı    -> 127.0.0.1:${barPort}`);
console.log(`  - Mutfak Yazıcı -> 127.0.0.1:${kitchenPort}`);

const shutdown = async () => {
  await Promise.all([barPrinter.stop(), kitchenPrinter.stop()]);
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
