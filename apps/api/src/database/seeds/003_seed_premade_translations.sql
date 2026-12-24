-- Batch 4 (Item 8): Idempotently populate EN/HI/GU translations for premade message templates

UPDATE message_templates
SET translations = jsonb_build_object(
  'en', 'Happy Birthday, {full_name}! Wishing you a wonderful year ahead filled with health and happiness.',
  'hi', 'जन्मदिन की हार्दिक शुभकामनाएँ, {full_name}! आने वाला वर्ष आपके लिए स्वास्थ्य और खुशियों से भरा हो।',
  'gu', 'જન્મદિવસની હાર્દિક શુભેચ્છાઓ, {full_name}! આવનારું વર્ષ તમારા માટે સ્વાસ્થ્ય અને ખુશીઓથી ભરેલું રહે.'
)
WHERE is_premade = TRUE
  AND client_id IS NULL
  AND name = 'Birthday Greeting'
  AND deleted_at IS NULL;

UPDATE message_templates
SET translations = jsonb_build_object(
  'en', 'Hello {full_name}, you are invited to our upcoming event. Please check the details or reply if you need assistance.',
  'hi', 'नमस्ते {full_name}, आपको हमारे आगामी कार्यक्रम में सादर आमंत्रित किया जाता है। कृपया विवरण देखें या सहायता के लिए उत्तर दें।',
  'gu', 'નમસ્તે {full_name}, અમારા આગામી કાર્યક્રમમાં તમને સાદર આમંત્રણ છે. કૃપા કરીને વિગતો જુઓ અથવા મદદ માટે જવાબ આપો.'
)
WHERE is_premade = TRUE
  AND client_id IS NULL
  AND name = 'Event / Outreach Notice'
  AND deleted_at IS NULL;

UPDATE message_templates
SET translations = jsonb_build_object(
  'en', 'Dear {full_name}, we warmly invite you to celebrate with us! Please find your personalized invitation attached.',
  'hi', 'प्रिय {full_name}, हम आपको हमारे साथ उत्सव मनाने के लिए सादर आमंत्रित करते हैं! कृपया आपका व्यक्तिगत निमंत्रण संलग्न देखें।',
  'gu', 'પ્રિય {full_name}, અમારી સાથે ઉજવણી કરવા માટે તમને હાર્દિક આમંત્રણ છે! કૃપા કરીને તમારું વ્યક્તિગત આમંત્રણ જોડાયેલ જુઓ.'
)
WHERE is_premade = TRUE
  AND client_id IS NULL
  AND name = 'Wedding / Celebration Invitation'
  AND deleted_at IS NULL;

UPDATE message_templates
SET translations = jsonb_build_object(
  'en', 'Hello {full_name}, your personalized document is ready. Please check the attached PDF for details.',
  'hi', 'नमस्ते {full_name}, आपका व्यक्तिगत दस्तावेज़ तैयार है। विवरण के लिए कृपया संलग्न PDF देखें।',
  'gu', 'નમસ્તે {full_name}, તમારો વ્યક્તિગત દસ્તાવેજ તૈયાર છે. વિગતો માટે કૃપા કરીને જોડાયેલ PDF જુઓ.'
)
WHERE is_premade = TRUE
  AND client_id IS NULL
  AND name = 'Document / Receipt Notice'
  AND deleted_at IS NULL;
