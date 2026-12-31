# How accurate is it?

Tested with recordings where the answer is known. No recordings or photos are kept in this repository.
Not tested yet: a real microphone, a real camera, and Chrome on an Android phone.

| Part | Test | Result |
|---|---|---|
| Pitch line, exact tones | Made-up tones D2 to C6: steady, vibrato and gliding, dull and bright | 0% wrong, 0% missed |
| Pitch line, speech | 440 recordings in two rounds, 20 speakers, none used for tuning (PTDB-TUG) | More than 1 semitone off: 0.1 to 0.7% (men), 0.6 to 5.4% (women). Typical error 0.05 semitone. Voice found: 80 to 85% (men), 88 to 94% (women) |
| No voice in the room | Made-up fan, hiss and mains hum, quiet to loud | Nothing drawn |
| Pitch line, singing | 40 recordings (vocadito) | More than 1 semitone off: 0.3 to 0.5%. Voice found: 99% |
| Match score, singing | The same song by other singers, or another song (VocalSet) | Middle score 88 to 95 or 4 to 7, in the right order 90 to 97% of the time |
| Match score, speech | 60 Indonesian recordings (FLEURS) with made-up imitations | Good 100, fair 94, a quarter of it 5 semitones too high 46 to 49, flat voice 0, another sentence 8 to 18 (1 in 10 gets about 50) |
| Match score, speech | The same sentence by people who were not imitating (PTDB-TUG) | Only 58% in the right order, close to guessing. Measured with the score before the last change |
| Vibrato | Songs sung with and without it (VocalSet) | Found in 97%, wrongly found in 3%. On scales 91% and 15% |
| Long notes | Long straight notes by professionals (VocalSet) | At least 9 in 10 called steady. No recordings labelled "shaky" were found |
| Colour and hints while matching | 4 real recordings copied in a higher voice, 0 to 1 s late (FLEURS) | 0 to 2% wrongly shown as off the path, no wrong hints. With 1.5 s made too high, "Lower" came up in both tests |
| Graph, heights stay put | 30 and 45 seconds played from start to end, and 146 seconds moved through, at 4 zoom levels | The same height of the voice stays on the same place: moved 0 pixels. Without an original, the heights widened in 3 of 60 recordings, once each |
| Colour of loud and soft parts | 50 Indonesian recordings (FLEURS) | 46% grey, 33% between, 22% purple. The same file made 14 dB quieter gets almost the same colours (at most 9% of the scale off). It shows loudness, not which words are stressed |
| Loudness graph under the line | A copy in another voice, at normal speed, and one 9 dB quieter with one second made 10 dB weaker | Good copy: usually 0.4 dB from the original. The weaker second shows as 9.4 dB lower, the rest within 1 dB. While speaking, your hills shift by at most 1.5 of the 30 dB in the graph |
| Picking a part and repeating it | Ctrl, Cmd or Shift and drag with the mouse, on the graph and on the small picture, and touch, half a second to 2 seconds, at 1× and 0.5× | The part, its ends, and pressing outside work. The marker is at most 0.03 s off, no click at the jump, and the scale stays the same. Slowed speech differs by 0.08 semitone in the middle case, 0.5 for the worst 5% of moments |
| Keys | Space after a click on every button, arrows pressed slowly, quickly, held and with Shift, S, + and −, [ and ], Esc, and walking with Tab | All did what they should, nothing happened twice. One arrow press is 0.5 s, quick presses grow to 3 s |
| Sound and marker together | WAV, MP3 (fixed and changing bitrate), M4A, WebM, and a video whose sound starts late: from the start, after jumps, and a part that repeats. What comes out is compared with the marker, counting the delay to the speaker (Chromium) | At most 0.004 s apart at 1×. Before, when the file itself was played, an MP3 was up to 1 s away after a jump and the video always 0.4 s. A headphone that does not tell its delay can't be corrected |
| Up, Down, Hold and Wavy | 300 made sounds with a known answer, a recitation (47 s), and 40 people reading aloud | Of the made sounds 92% got the right word, and 80% of the wavy ones. In the recitation all 25 ups and downs really went that way, and 12% of the time is wavy. Reading aloud is called wavy 1.3% of the time. Tuned on this one recitation, and near the limit the same waves can be called up and down when the file is cut elsewhere |
| Learning part by part, the cuts | A recitation (47 s) and 146 s of speech | 10 and 27 parts, usually 4.6 to 4.9 s, at most 6.1 s. No voice was left out |
| Learning part by part, the one tip | 37 parts of those recordings, resung by the computer with one known mistake | An exact copy, 3 semitones higher, or all of it 12% slower: never a tip. A held sound 3 semitones off: right in 38 of 44. An up or down left out: right in only 4 of 19, mostly no tip because the score was still above 90 |
| Too short or too long | One held sound of those parts made half, 1.5 times or twice as long | Right in 46 of 48, and the seconds usually 0.03 s off (9 in 10 within 0.12 s) |
| Why a part is called strong | 60 rows of 9 made syllables, one of them louder, longer or higher | Found in 55, and the right reason was always there. A higher one was often called louder too |
| Learning part by part, hearing both | The sound the browser plays after a copy made 3.01 semitones higher | The original, then the copy: 3.01 semitones higher, at the same moment 97% of the time, 0.1 dB apart. Not tested yet: people really learning with it |
| Slower playback | Steps of known height, recorded as they come out of the browser (Chromium) | Height changes by less than 0.02 semitone at 0.75× and 0.5×. The marker is at most 0.03 s off. A copy at half speed scores 99 against the slowed path, and 54 against the normal one |
| Small picture of the recording | Press, drag past the end, arrow keys, and press while playing, at phone and computer size | All went to the right moment |
| Laptop sound, from another tab | A real shared tab in Chromium on Linux | The line had the heights of the sound that was playing. Not tested: Windows, Mac, and a real YouTube page. It is only offered in Chrome, Edge and relatives on a computer |
| Laptop sound, with something behind the voice | 45 seconds of Indonesian speech (FLEURS) with made-up music, or with a second voice | More than 1 semitone off with music 20, 10 and 0 dB softer: 3%, 23% and 48%. With a second voice: 3%, 16% and 27%. In the pauses the line follows the background |
| Strong parts, stressed words | 326 English sentences with labelled emphasis, one speaker (EMNS) | Not reliable: a mark is on an emphasised word 43% of the time, by chance 29%. Even with 16 properties of the sound, the surest marks reached about 50% |
| Strong parts, yours next to the original | 90 Indonesian recordings (FLEURS), copied in another voice, room and loudness | Wrongly called weaker: 2%. Made weaker on purpose: noticed in 83% |
| Timing | One recording, moved by 0 to 1.3 s | Exact in the calculation. In the browser about 0.2 s off |
| Speed | 88 Indonesian recordings (FLEURS), syllables counted from the text | Counts 87% of the syllables, usually 78 to 96%. Fair for comparing two recordings, not an exact count. Long sung notes can count as more than one beat |
| Breath | | Not proven: no recordings with known answers |
| Eye contact | Photos of 56 people | 10 degrees below the camera still counts as eye contact for 25% |

In the last round, 158 moments of women's speech differed from the reference. In 93 of them the sound itself fits our answer better,
in 32 both fit equally, and in 33 the reference fits better. Many are creaky voices at the end of a sentence. No pitch reader gets 100%.

The limits for vibrato and speed, and the rules of the score were chosen while looking at these recordings, so expect real results to be a little worse.

## Recordings used

- VocalSet 1.1, https://zenodo.org/records/1442513, CC BY 4.0
- vocadito, https://zenodo.org/records/5578807, CC BY 4.0
- PTDB-TUG, https://www.spsc.tugraz.at, ODbL 1.0 and DbCL 1.0
- FLEURS, https://huggingface.co/datasets/google/fleurs, CC BY 4.0
- EMNS, https://www.openslr.org/136, Apache 2.0
- FDA evaluation database, University of Edinburgh. It names no license. Used to choose one number in the pitch reader.
- Columbia Gaze, non-commercial use only. Used to measure the eye check.
