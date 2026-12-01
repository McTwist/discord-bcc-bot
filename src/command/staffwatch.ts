import { Client, Collection, User } from "discord.js";

import CommandArguments from "./arguments";
import { stringify } from "node:querystring";

// TODO: Fix this mess, and make it smarter

function filterNull<T>(l: (T | null)[]) {
    return l.filter(a => a !== null);
}

function extractEmote(emote: string) {
    if (emote.startsWith('<')) {
        const matches = emote.match(/<\:[^\:]+\:(\d+)/);
        if (matches) {
            return matches[1];
        } else {
            return emote;
        }
    } else {
        return emote;
    }
}

export function createStaffwatch(client: Client, staffChannel: string, staffWatchRole: string, muteRole: string, moderationRoles: string[]) {
    return async function({channel, isMod, msg}: CommandArguments) {
        if (!isMod) {
            return;
        }

        const parts = msg.content.split(" ").slice(1);
        if (parts.length < 1) {
            await msg.reply("No message ID is present. (1st arg)");
            return;
        }

        if (parts.length < 2) {
            await msg.reply("No raffle emote is present. (2nd arg)");
            return;
        }
        const messageSearch = parts[0];
        const emotes = parts.splice(1);

        const safeEmotes = emotes.map(extractEmote);

        const channels = client.channels.cache;
        await channel.sendTyping();
        const messages = filterNull(await Promise.all(channels
            .filter(ch => ch.isTextBased())
            .map(ch => ch.messages.fetch(messageSearch).catch(() => null))));

        if (messages.length === 0) {
            await msg.reply("No valid message.");
            return;
        }
        
        try {
            await Promise.all(
                messages.map(async wantedMessage => {
                    const guild = wantedMessage.guild;
                    if (!guild) {
                        await channel.send("Message not part of guild");
                        return;
                    }
                    const wantedReactions = safeEmotes.map(safeEmote => wantedMessage.reactions.resolve(safeEmote));
                    await Promise.all(wantedReactions.map(async (wantedReaction, index) => {
                        if (!wantedReaction) {
                            await channel.send(`Could not find reaction ${emotes[index]}`);
                            return;
                        }
                    }));
                    const foundReactions = filterNull(await Promise.all(
                        wantedReactions.map(async (foundReaction, index) => {
                            if (foundReaction?.count === 0) {
                                await channel.send(`No reactions on ${emotes[index]}`);
                                return null;
                            }
                            return foundReaction;
                        })));
                    if (foundReactions.length === 0) {
                        await channel.send(`No reactions on any emote`);
                        return;
                    }
                    const role = await guild.roles.fetch(staffWatchRole);
                    const previousMembers = [...(role?.members.values() || [])];
                    const eout: string[] = [];
                    const splitUsers = await Promise.all(foundReactions.map(foundReaction => foundReaction.users.fetch()));
                    const users = splitUsers.reduce((p, u) => 
                        u.merge(p,
                            x => ({ keep: true, value: x }),
                            y => ({ keep: true, value: y }),
                            (x, _) => ({ keep: true, value: x }),),
                        new Collection<string, User>())
                    const guildMembers = await guild.members.fetch({user: [...users.values()]});
                    const newMembers = filterNull(guildMembers.map(guildMember => {
                        const roles = guildMember.roles.cache;
                        if (roles.has(staffWatchRole)) {
                            eout.push(`<@${guildMember.user.id}> -- *previously Staff Watch*`);
                            return null;
                        } else if (roles.has(muteRole)) {
                            eout.push(`<@${guildMember.user.id}> -- *muted*`);
                            return null;
                        } else if (roles.hasAny(...moderationRoles)) {
                            eout.push(`<@${guildMember.user.id}> -- *is considered a staff member*`);
                            return null;
                        }
                        return guildMember;
                    }))
                        .sort(() => 0.5 - Math.random())
                        .slice(0, 5);

                    if (newMembers.length === 0) {
                        await msg.reply("No eligible new staff watch members were found, nothing has been changed.");
                        return;
                    }

                    const out = newMembers.map(member => `<@${member.user.id}>`);
                    await Promise.all(newMembers.map(member => member.roles.add(staffWatchRole)));
                    await Promise.all(previousMembers.map(member => member.roles.remove(staffWatchRole)));
                    const staffTextChannel = await client.channels.fetch(staffChannel);
                    if (staffTextChannel?.isSendable()) {
                        await staffTextChannel.send(`**Setting staff watch to:**\n${out.join("\n")}\n\n**Excluded from drawing:**\n${eout.join("\n")}`);
                    }
                })
            );
        } catch (e) {
            console.error(e);
        }
    };
}
