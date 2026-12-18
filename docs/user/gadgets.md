# Companion gadgets

A companion gadget is a small device with a screen, buttons or a light that sits beside you and shows what your threads are doing. It lists the threads that need you first, and lets you approve or decline a request or stop a thread without opening the app.

## Prerequisites

- **A gadget on your local network**: The gadget connects straight to the machine running T3 Code, by that machine's address. It does not go through T3 Connect, so the gadget and the machine must be on the same network (or another network where the gadget can reach that address).
- **Network access turned on**: On the desktop app, enable **Settings → Sharing & access → Network access**. On a CLI host, run `t3 up --lan` or `t3 serve --lan`. See [Remote access](./remote-access.md#pair-over-a-lan-or-private-network).
- **Firmware on the device**: Building, flashing and joining the gadget to Wi-Fi are covered in the [firmware guide](../../firmware/README.md), which also has a desktop simulator for trying gadgets without hardware.

## Pair a gadget

1. Open **Settings → Gadgets** and choose **Add gadget**. A pairing code appears.
2. Enter the code on the gadget. It works once and expires after five minutes; choose **Add gadget** again for a new one.
3. The gadget appears in the list and shows **Online** while it is connected.

After a run of wrong codes, pairing pauses for a minute for every device. Wait, then enter the code again.

## Choose what a gadget may do

Each gadget has its own switches, and a change applies at once, even while the gadget is connected:

- **Approve and decline requests** (on by default): Answer an agent's approval requests from the gadget.
- **Stop threads** (on by default): Interrupt a running thread.
- **Send dictated messages** (off by default): Let the gadget put text into your threads. Turn this on only for a gadget you keep with you, since whoever holds it can then give your agents instructions.

**Followed projects** limits a gadget to the projects you pick: it shows and acts on threads from those projects only. With none selected, it follows every project.

Use **Rename** to change the name the gadget shows the next time it connects.

## Adjust a gadget

Each gadget in **Settings → Gadgets** has its own settings, sent to it as soon as you change them and kept by the gadget across restarts:

- **Screen**: Which way up the screen is, and how bright.
- **Light**: Its brightness, whether it lights only for threads that need you or also for threads at work, how it draws your attention, and the colour for each thread state. The screen uses the same colours.
- **Buttons**: What each press, double press, triple press, hold or dial turn does, and how quick a double press or how long a hold has to be.

Only what a gadget has is offered, and a gadget needs to have connected once before its buttons can be changed. Whatever is set to approve still works only on the screen showing the request, after a hold.

## Remove a lost or retired gadget

Choose **Remove gadget** in **Settings → Gadgets**. The gadget is disconnected immediately and can no longer connect or answer requests. To use it again, pair it with a new code.

## Notes

- A gadget shows threads that are working, waiting for an approval or an answer, failed, or recently finished. A question that needs an answer is shown on the gadget and answered in the app.
- A gadget also shows threads from the environments this one is [linked to](./remote-access.md#link-another-environment), and can stop them. It shows their approval requests but cannot answer them: approve those on the environment the thread runs on, which the gadget names. A gadget that follows only some projects shows no linked threads, since those projects are on another environment. Linked threads can take a few seconds to update.
- Each thread a connected gadget shows gets a short running summary of what it is doing. These are the same summaries companion mode shows, written by your text generation model, so they use that model while a gadget is connected and stop when none is.
- Left alone while nothing needs you, a gadget with a screen shows the time with a small creature for each thread: running threads swim, finished ones rest. Its buttons, dial or touch screen play with them, and it returns to the thread list as soon as a thread needs you.
- Threads ask for approval according to their [permission mode](./permission-modes.md); a gadget answers the same requests the app would show you.
- Agents can see your gadgets and whether each is connected, but cannot pair, change or remove one.
