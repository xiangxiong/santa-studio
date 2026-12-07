const style = (id, name, art, kind, limit) => ({ id, name, art, kind, limit });

const familyPets = style('christmas-family-pets', 'Family & Pets', 13, 'family', 3);
const solo = [
  style('christmas-gift-glam', 'Christmas Gift Glam', 2, 'photo', 1),
  style('little-christmas-surprise', 'Little Christmas Surprise', 3, 'photo', 1),
  style('golden-ornament-moment', 'Golden Ornament Moment', 4, 'photo', 1),
  style('modern-holiday-chic', 'Modern Holiday Chic', 5, 'photo', 1),
  style('candy-cane', 'Candy Cane', 6, 'photo', 1),
  style('solo-portrait', 'Solo Portrait', 7, 'photo', 1),
];
const couple = [
  style('christmas-eve-with-pup', 'Christmas Eve With Pup', 13, 'couple', 2),
  style('cozy-christmas-couple', 'Cozy Christmas Couple', 9, 'couple', 2),
  style('winter-romance-portrait', 'Winter Romance Portrait', 16, 'couple', 2),
  style('under-the-christmas-garland', 'Under The Christmas Garland', 10, 'couple', 2),
  style('romantic-couple', 'Romantic Couple', 5, 'couple', 2),
];
const familyThree = [
  style('reindeer-family-fun', 'Reindeer Family Fun', 10, 'family', 3),
  style('christmas-girls-night', 'Christmas Girls Night', 4, 'family', 3),
  style('family-christmas-joy', 'Family Christmas Joy', 1, 'family', 3),
  style('family-of-3', 'Family of 3', 12, 'family', 3),
  familyPets,
];
const familyFour = [
  style('woodland-family-christmas', 'Woodland Family Christmas', 16, 'family', 4),
  style('santa-hat-family', 'Santa Hat Family', 1, 'family', 4),
  style('matching-christmas-sweaters', 'Matching Christmas Sweaters', 14, 'family', 4),
  style('christmas-family-portrait', 'Christmas Family Portrait', 10, 'family', 4),
  style('family-pajamas', 'Family Pajamas', 12, 'family', 4),
  style('winter-wonderland', 'Winter Wonderland', 16, 'family', 4),
];
const pets = [
  style('snowy-christmas', 'Snowy Christmas', 8, 'pet', 1),
  style('cozy-fireplace', 'Cozy Fireplace', 13, 'pet', 1),
  style('festive-sweater', 'Festive Sweater', 8, 'pet', 1),
  style('festive-wreath', 'Festive Wreath', 13, 'pet', 1),
  style('christmas-gift-pup', 'Christmas Gift Pup', 8, 'pet', 1),
  familyPets,
  style('solo-pet', 'Solo Pet', 13, 'pet', 1),
];
const santa = [
  style('doorbell-camera', 'Doorbell Camera', 15, 'doorbell', 1),
  style('add-santa-auto', 'Auto Placement', 11, 'santa', 1),
  style('add-santa-by-tree', 'By the Tree', 1, 'santa', 1),
  style('add-santa-leaving-gifts', 'Leaving Gifts', 3, 'santa', 1),
  style('add-santa-eating-cookies', 'Eating Cookies', 13, 'santa', 1),
  style('add-santa-at-door', 'At the Door', 15, 'santa', 1),
  style('photo-with-santa', 'With Santa', 11, 'santa', 1),
];
const sweaters = [
  style('ugly-sweater-surprise', 'Surprise Me', 14, 'sweater', 1),
  style('ugly-sweater-reindeer', 'Funny Reindeer', 14, 'sweater', 1),
  style('ugly-sweater-tree', 'Christmas Tree', 7, 'sweater', 1),
  style('ugly-sweater-santa', 'Funny Santa', 11, 'sweater', 1),
  style('ugly-sweater-snowman', 'Snowman', 16, 'sweater', 1),
  style('ugly-sweater-3d', '3D Decorations', 3, 'sweater', 1),
  style('ugly-sweater-gingerbread', 'Gingerbread', 4, 'sweater', 1),
];
const avatars = [
  style('pfp-classic-santa-hat', 'Classic Santa Hat', 7, 'Solo', 1),
  style('pfp-reindeer-antlers', 'Reindeer Antlers', 14, 'Solo', 1),
  style('pfp-gingerbread-cookie', 'Gingerbread Cookie', 4, 'Solo', 1),
  style('pfp-snowman-hat', 'Snowman Hat', 16, 'Solo', 1),
  style('pfp-christmas-elf', 'Christmas Elf', 5, 'Solo', 1),
  style('pfp-candy-cane-avatar', 'Candy Cane Avatar', 6, 'Solo', 1),
  style('pfp-green-fuzzy-hat', 'Green Fuzzy Hat', 14, 'Solo', 1),
  style('pfp-snowy-winter', 'Snowy Winter', 16, 'Solo', 1),
  style('pfp-red-ornament', 'Red Ornament', 4, 'Solo', 1),
  style('pfp-matching-santa-couple', 'Matching Santa Couple', 9, 'Couple', 1),
  style('pfp-santa-pet', 'Santa Pet', 13, 'Pets', 1),
  style('pfp-pop-art-santa', 'Pop Art Santa', 17, 'Solo', 1),
  style('pfp-gift-wrap-surprise', 'Gift Wrap Surprise', 3, 'Solo', 1),
  style('pfp-snowy-anime-girl', 'Snowy Anime Girl', 17, 'Solo', 1),
  style('pfp-christmas-bauble-glam', 'Christmas Bauble Glam', 4, 'Solo', 1),
  style('pfp-cozy-santa-selfie', 'Cozy Santa Selfie', 7, 'Solo', 1),
  style('pfp-christmas-couple-ring', 'Christmas Couple Ring', 9, 'Couple', 1),
  style('pfp-anime-besties', 'Anime Besties', 17, 'Couple', 1),
  style('pfp-festive-besties', 'Festive Besties', 5, 'Couple', 1),
  style('christmas-gift-pup', 'Christmas Gift Pup', 8, 'Pets', 1),
  style('family-christmas-pajamas', 'Family Christmas Pajamas', 12, 'Family', 1),
  style('christmas-family-trio', 'Christmas Family Trio', 10, 'Family', 1),
];

export const categories = [
  { name: '1 Person', limit: 1, styles: solo },
  { name: '2 People', limit: 2, styles: couple },
  { name: '3 People', limit: 3, styles: familyThree },
  { name: '4 People', limit: 4, styles: familyFour },
  { name: 'Pets', limit: 1, styles: pets },
  { name: 'Add Santa', limit: 1, styles: santa },
  { name: 'Ugly Sweater', limit: 1, styles: sweaters },
];

export const tools = [
  {
    slug: 'christmas-pfp-maker', kind: 'avatar', nav: 'Christmas PFP',
    title: 'Christmas PFP – AI Holiday Profile Picture', eyebrow: 'Christmas profile pictures',
    description: 'Make a Christmas profile picture from a selfie. Choose a festive style, upload your photo and get a square avatar for your favorite social or messaging app.',
    categories: ['All', 'Solo', 'Couple', 'Pets', 'Family'], styles: avatars,
    defaultRatio: '1:1', fixedRatio: '1:1', max: 1, hero: [3, 7, 17],
    note: 'Upload one photo with a clear view of the face or subject.', cta: 'Create My Christmas PFP',
    highlights: ['Square 1:1 output', 'Photo and illustrated styles', 'Made for profile pictures'],
  },
  {
    slug: 'ai-christmas-family-photo', kind: 'family', nav: 'Family Photo',
    title: 'AI Christmas Family Photo Generator', eyebrow: 'Family holiday portraits',
    description: 'Bring the whole family together in a festive scene using a group photo or separate portraits. Choose a scene for three or four people first, then upload the matching photos.',
    styles: [...familyThree, ...familyFour], max: 4, defaultRatio: '3:4', hero: [0, 1],
    note: 'Upload one matching group photo or separate portraits for the people in your chosen scene.', cta: 'Create My Family Photo',
    highlights: ['Combine separate family portraits', '3- and 4-person scenes', 'Use a family photo you have', 'No prompt writing'],
  },
  {
    slug: 'add-santa-to-photo', kind: 'santa', nav: 'Add Santa',
    title: 'Add Santa to Photo with AI', eyebrow: 'A surprise in your own photo',
    description: 'Keep your family picture, living room or Christmas tree and invite Santa into the scene. Upload the original photo and let the editor find a natural position for Santa.',
    styles: santa.slice(1), defaultRatio: '3:4', max: 1, hero: [0, 11],
    note: 'Upload one photo with room in the scene for Santa.', cta: 'Add Santa to My Photo',
    highlights: ['Use a photo you already have', 'Automatic placement', 'Preserve the original scene', 'No manual masking'],
  },
  {
    slug: 'santa-video-maker', kind: 'video', nav: 'Santa Video',
    title: 'Create a Personalized Santa Video for Kids', eyebrow: 'A Christmas message made just for them',
    description: 'Create a personalized greeting from Santa with one or two names and a short wish. Preview the message and download your vertical video.',
    defaultRatio: '9:16', fixedRatio: '9:16', hero: [11], cta: 'Create My Santa Video',
  },
  {
    slug: 'christmas-couple-photo', kind: 'couple', nav: 'Christmas Couple Photo',
    title: 'Christmas Couple Photo Generator', eyebrow: 'Holiday portraits for two',
    description: 'Create a Christmas portrait for two from a favorite photo together or two separate portraits. Pick a holiday scene, upload photos of both people and make an image you can share.',
    styles: couple, defaultRatio: '3:4', max: 2, hero: [9, 16, 10, 5],
    note: 'Use one photo that shows both people or two individual portraits.', cta: 'Create My Couple Photo',
    highlights: ['One photo together or two separate portraits', 'Scenes made for two', 'A festive portrait without a photoshoot', 'No prompt needed'],
  },
  {
    slug: 'ai-christmas-card', kind: 'card', nav: 'Christmas Card Maker',
    title: 'AI Christmas Card Maker', eyebrow: 'Holiday greeting card portraits',
    description: 'Turn a favorite selfie, family photo or pet picture into a personalized Christmas card. Choose a holiday portrait style, then use the card editor to add a greeting and family signature. Preview your design and print it or save a PDF.',
    styles: [...solo.slice(0, 4), ...couple.slice(0, 4), ...familyThree.slice(0, 3), ...familyFour.slice(0, 4), pets[4]],
    defaultRatio: '3:4', max: 4, hero: [12, 1, 9, 8],
    note: 'Upload a portrait or matching group photo for your chosen card style.', cta: 'Create My Christmas Card Photo',
    highlights: ['Family, couple, solo and pet styles', 'Use a group photo or separate portraits', 'Make festive card artwork', 'Add a greeting and signature', 'Print a 5 × 7 in card'],
  },
  {
    slug: 'christmas-pet-photo', kind: 'pet', nav: 'Christmas Pet Photos',
    title: 'Christmas Pet Photo Generator', eyebrow: 'Dog and cat Christmas portraits',
    description: 'Give your dog or cat a festive portrait with a choice of six holiday scenes and a single reference photo.',
    styles: pets.filter(template => template !== familyPets), defaultRatio: '3:4', max: 1, hero: [13, 22, 8, 19],
    note: 'Upload one clear photo of one dog or cat with its eyes and markings visible.', cta: 'Create My Pet Photo',
    highlights: ['Made for one dog or cat', 'Six festive styles', 'Use their real coat and markings'],
  },
  {
    slug: 'ugly-christmas-sweater-photo', kind: 'sweater', nav: 'Ugly Christmas Sweater Photo',
    title: 'AI Ugly Christmas Sweater Photo Generator', eyebrow: 'Funny holiday outfit try-on',
    description: 'Turn the visible top in your portrait into a colorful Christmas sweater. Pick a festive knit or get a surprise. The original image is used as the edit base so your face, pose and background can stay recognizable.',
    styles: sweaters, defaultRatio: '3:4', max: 1, hero: [14],
    note: 'Upload one single-person photo with the upper-body clothing clearly visible.', cta: 'Create My Sweater Photo',
    highlights: ['Six styles plus a surprise', 'One photo and one clothing edit', 'Festive knit textures', 'No prompt writing'],
  },
  {
    slug: 'add-santa-to-ring-doorbell', kind: 'doorbell', nav: 'Santa on Ring Camera',
    title: 'Add Santa to a Ring Doorbell Photo', eyebrow: 'Doorbell camera Christmas surprise',
    description: 'Make a Christmas Eve surprise from your doorbell or security camera screenshot. Upload the picture and place Santa inside the existing view, keeping the porch, people and lighting in the composition.',
    defaultRatio: '16:9', max: 1, hero: [20, 23],
    note: 'Upload one still image from your doorbell or security camera. A 16:9 result best fits most screenshots.',
    cta: 'Add Santa to My Doorbell Photo',
    highlights: ['Works with camera screenshots', 'Keep the camera viewpoint', 'Edit a single still image', 'No prompt writing'],
  },
];
